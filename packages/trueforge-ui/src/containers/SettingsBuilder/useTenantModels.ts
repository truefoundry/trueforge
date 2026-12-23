'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import {
  useCatalogServer,
  useOptionalRefreshServerCapabilities,
  useOptionalServer,
} from '../../server/ServerContext.js';
import type {
  ModelCatalogServer,
  ModelEntry,
  ModelProviderBase,
  ModelProviderCatalogEntry,
  ModelSelection,
} from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { useToasterOptional } from '../ToasterContainer.js';
import { fullModelName } from './configuredModelGroups.js';
import { useModelProviderCatalogQuery, useModelProvidersQuery } from './useModelProviderQueries.js';

const NO_PROVIDERS: ModelProviderBase[] = [];
const NO_ACCOUNTS: ModelProviderCatalogEntry[] = [];
const NO_MODELS: ModelSelection[] = [];

export type UseTenantModels = {
  /** Selected TrueFoundry provider rows, undefined until the list loads. Empty means every gateway model is reachable. */
  providers: readonly ModelProviderBase[] | undefined;
  /** Gateway accounts the admin can pick from. */
  accounts: readonly ModelProviderCatalogEntry[];
  /** `account/model` names currently stored on the selection rows. */
  selectedNames: readonly string[];
  /** Selected models with Auto tiers and limits. */
  models: readonly ModelSelection[];
  modelsReady: boolean;
  loading: boolean;
  loadError: string | null;
  saving: boolean;
  /** Replaces the selection; rejects with the server's reason so the caller can show it where the admin acted. */
  saveSelection: (names: string[]) => Promise<void>;
};

function accountOf(fullName: string): string {
  const slash = fullName.indexOf('/');
  return slash > 0 ? fullName.slice(0, slash) : fullName;
}

function modelNameOf(fullName: string): string {
  const slash = fullName.indexOf('/');
  return slash > 0 ? fullName.slice(slash + 1) : fullName;
}

function sameNames(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every(name => rightSet.has(name));
}

/** Models to write for one account: catalog rows for names still offered, else the stored row so an unavailable model can stay until it is dropped. */
function modelsForAccount({
  account,
  names,
  catalog,
  stored,
}: {
  account: string;
  names: readonly string[];
  catalog: readonly ModelProviderCatalogEntry[];
  stored: ModelProviderBase | undefined;
}): ModelEntry[] {
  const offered = catalog.find(entry => entry.name === account)?.models ?? [];
  const models: ModelEntry[] = [];
  for (const fullName of names) {
    const name = modelNameOf(fullName);
    const fromCatalog = offered.find(model => model.name === name);
    if (fromCatalog !== undefined) {
      models.push(fromCatalog);
      continue;
    }
    const fromStored = stored?.models.find(model => model.name === name);
    if (fromStored !== undefined) {
      models.push(fromStored);
      continue;
    }
    throw new Error(`Model ${fullName} is not available in TrueFoundry.`);
  }
  return models;
}

/**
 * Writes the selection as one TrueFoundry provider row per gateway account. Creates and updates run before deletes so a
 * mid-save failure does not drop the tenant back to "every gateway model is reachable".
 */
async function writeSelection({
  names,
  providers,
  accounts,
  modelCatalog,
}: {
  names: readonly string[];
  providers: readonly ModelProviderBase[];
  accounts: readonly ModelProviderCatalogEntry[];
  modelCatalog: ModelCatalogServer;
}): Promise<void> {
  const wanted = new Map<string, string[]>();
  for (const fullName of names) {
    const account = accountOf(fullName);
    const list = wanted.get(account) ?? [];
    list.push(fullName);
    wanted.set(account, list);
  }
  const storedByName = new Map(providers.map(provider => [provider.name, provider]));

  for (const [account, accountNames] of wanted) {
    const models = modelsForAccount({
      account,
      names: accountNames,
      catalog: accounts,
      stored: storedByName.get(account),
    });
    if (models.length === 0) continue;
    const stored = storedByName.get(account);
    if (stored === undefined) {
      await modelCatalog.createModelProvider({ type: 'truefoundry', name: account, apiKey: '', models });
      continue;
    }
    if (
      !sameNames(
        stored.models.map(model => model.name),
        models.map(model => model.name),
      )
    ) {
      await modelCatalog.updateModelProvider({
        id: stored.id,
        type: 'truefoundry',
        name: account,
        apiKey: '',
        models,
      });
    }
  }

  const deleteModelProvider = modelCatalog.deleteModelProvider;
  for (const provider of providers) {
    if (wanted.has(provider.name)) continue;
    if (deleteModelProvider === undefined) {
      throw new Error('This host cannot delete model providers.');
    }
    await deleteModelProvider({ id: provider.id });
  }
}

/**
 * The tenant's TrueFoundry model selection: gateway accounts from the catalog, stored rows from model providers, and
 * Auto tiers from the model listing.
 */
export function useTenantModels({
  enabled,
  withModels,
}: {
  enabled: boolean;
  /** Only Auto tiers need the resolved listing; without it rows show the limits saved on each provider. */
  withModels: boolean;
}): UseTenantModels {
  const { modelCatalog } = useCatalogServer();
  const server = useOptionalServer();
  const refreshCapabilities = useOptionalRefreshServerCapabilities();
  const queryClient = useServerQueryClient();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();

  const providersQuery = useModelProvidersQuery({ enabled });
  const catalogQuery = useModelProviderCatalogQuery({ enabled });
  const providersData = providersQuery.data;
  const tenantProviders = useMemo(
    () => providersData?.filter(provider => provider.type === 'truefoundry'),
    [providersData],
  );

  const modelsQuery = useQuery(
    {
      queryKey: queryKeys.catalog.models(),
      queryFn: () => (server == null ? Promise.reject(new Error('Server is not configured.')) : server.getModels()),
      enabled: enabled && server != null && withModels,
    },
    queryClient,
  );

  const providers = tenantProviders;
  const accounts = (catalogQuery.data ?? NO_ACCOUNTS).filter(entry => entry.type === 'truefoundry');
  const selectedNames =
    providers === undefined
      ? []
      : providers.flatMap(provider => provider.models.map(model => fullModelName({ provider, model })));

  const saveMutation = useMutation(
    {
      // Serialize with Auto routing saves so a selection write and an Auto PATCH cannot race the candidate prune.
      scope: { id: 'tenant-configuration' },
      mutationFn: async (names: string[]) => {
        // Read the cache at save time: the mutation can close over the render where the catalog had not loaded yet.
        const listed = queryClient.getQueryData<ModelProviderBase[]>(queryKeys.settings.modelProviders());
        const catalog = queryClient.getQueryData<ModelProviderCatalogEntry[]>(
          queryKeys.settings.modelProviderCatalog(),
        );
        if (listed === undefined || catalog === undefined) {
          throw new Error('Model selection is still loading.');
        }
        await writeSelection({
          names,
          providers: listed.filter(provider => provider.type === 'truefoundry'),
          accounts: catalog.filter(entry => entry.type === 'truefoundry'),
          modelCatalog,
        });
      },
      onSuccess: async (_saved, names) => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelProviders() }),
          // With Auto off nothing here reads the listing, so it is only marked stale for pickers to refetch on mount.
          queryClient.invalidateQueries({
            queryKey: queryKeys.catalog.models(),
            refetchType: withModels ? 'active' : 'none',
          }),
          queryClient.invalidateQueries({ queryKey: queryKeys.settings.configuration() }),
        ]);
        refreshCapabilities?.();
        toaster?.showSuccess({ title: 'Models updated' });
        track(AnalyticsEvents.Settings.TENANT_MODELS_SAVED, { model_count: names.length });
      },
      onError: async () => {
        await queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelProviders() });
      },
    },
    queryClient,
  );

  const loadError = providersQuery.isError
    ? getErrorMessage(providersQuery.error, 'Failed to load the model settings')
    : catalogQuery.isError
      ? getErrorMessage(catalogQuery.error, 'Failed to load models')
      : withModels && modelsQuery.isError
        ? getErrorMessage(modelsQuery.error, 'Failed to load models')
        : null;

  const saveSelection = async (names: string[]) => {
    await saveMutation.mutateAsync(names);
  };

  return {
    providers: tenantProviders ?? (providersQuery.isSuccess ? NO_PROVIDERS : undefined),
    accounts,
    selectedNames,
    models: withModels ? (modelsQuery.data ?? NO_MODELS) : NO_MODELS,
    modelsReady: !withModels || modelsQuery.isSuccess,
    loading: enabled && (providersQuery.isPending || catalogQuery.isPending),
    loadError,
    saving: saveMutation.isPending,
    saveSelection,
  };
}
