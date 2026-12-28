'use client';

import { useMutation } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useCatalogServer, useOptionalRefreshServerCapabilities } from '../../server/ServerContext.js';
import type {
  ModelCatalogServer,
  ModelEntry,
  ModelProviderBase,
  ModelProviderCatalogEntry,
} from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { useToasterOptional } from '../ToasterContainer.js';
import { fullModelName } from './configuredModelGroups.js';
import { useModelProviderCatalogQuery, useModelProvidersQuery } from './useModelProviderQueries.js';

const NO_PROVIDERS: ModelProviderBase[] = [];

export type UseTenantModels = {
  /** Selected TrueFoundry provider rows, undefined until the list loads. Empty means every gateway model is reachable. */
  providers: readonly ModelProviderBase[] | undefined;
  /** Gateway accounts the admin can pick from, undefined until the catalog loads. */
  accounts: readonly ModelProviderCatalogEntry[] | undefined;
  /** `account/model` names currently stored on the selection rows. */
  selectedNames: readonly string[];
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
 * Saves the selection. Removing a single model is a delete, which skips the server's slow gateway lookup; anything else
 * is one all-or-nothing save of the complete list. Returns the providers as they are after the save.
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
}): Promise<ModelProviderBase[]> {
  const wanted = new Set(names);
  const stored = providers.flatMap(provider =>
    provider.models.map(model => ({ provider, model, fullName: fullModelName({ provider, model }) })),
  );
  const storedNames = new Set(stored.map(row => row.fullName));
  const removed = stored.filter(row => !wanted.has(row.fullName));
  const hasAdditions = names.some(name => !storedNames.has(name));
  if (removed.length === 0 && !hasAdditions) return [...providers];

  const [onlyRemoval] = removed;
  if (onlyRemoval !== undefined && removed.length === 1 && !hasAdditions) {
    const { provider, model } = onlyRemoval;
    if (provider.models.length === 1 && modelCatalog.deleteModelProvider !== undefined) {
      await modelCatalog.deleteModelProvider({ id: provider.id });
      return providers.filter(item => item.id !== provider.id);
    }
    if (modelCatalog.deleteModel !== undefined) {
      await modelCatalog.deleteModel({ providerId: provider.id, modelName: model.name });
      // Removing the last model removes the provider.
      return providers
        .map(item =>
          item.id === provider.id ? { ...item, models: item.models.filter(({ name }) => name !== model.name) } : item,
        )
        .filter(item => item.models.length > 0);
    }
  }

  if (modelCatalog.replaceModelProviders === undefined) {
    throw new Error('This host cannot save a model selection.');
  }
  const namesByAccount = new Map<string, string[]>();
  for (const fullName of wanted) {
    const account = accountOf(fullName);
    namesByAccount.set(account, [...(namesByAccount.get(account) ?? []), fullName]);
  }
  return modelCatalog.replaceModelProviders({
    providers: [...namesByAccount].map(([account, accountNames]) => ({
      type: 'truefoundry',
      name: account,
      apiKey: '',
      models: modelsForAccount({
        account,
        names: accountNames,
        catalog: accounts,
        stored: providers.find(provider => provider.name === account),
      }),
    })),
  });
}

/** The tenant's TrueFoundry model selection: gateway accounts from the catalog and stored rows from model providers. */
export function useTenantModels({ enabled }: { enabled: boolean }): UseTenantModels {
  const { modelCatalog } = useCatalogServer();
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

  const providers = tenantProviders;
  const accounts = catalogQuery.data?.filter(entry => entry.type === 'truefoundry');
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
        // A removal can be confirmed before the catalog arrives; it needs only the stored rows, so it does not wait.
        const listed = queryClient.getQueryData<ModelProviderBase[]>(queryKeys.settings.modelProviders());
        const catalog = queryClient.getQueryData<ModelProviderCatalogEntry[]>(
          queryKeys.settings.modelProviderCatalog(),
        );
        if (listed === undefined) {
          throw new Error('Model selection is still loading.');
        }
        return writeSelection({
          names,
          providers: listed.filter(provider => provider.type === 'truefoundry'),
          accounts: catalog?.filter(entry => entry.type === 'truefoundry') ?? [],
          modelCatalog,
        });
      },
      onSuccess: async (saved, names) => {
        // Listing providers waits on the gateway for seconds, so show the saved result instead of refetching. A read
        // already in flight may carry the pre-save list and must not overwrite it.
        await queryClient.cancelQueries({ queryKey: queryKeys.settings.modelProviders() });
        queryClient.setQueryData(queryKeys.settings.modelProviders(), saved);
        if (saved.length === 0) {
          // The page now lists the gateway catalog itself, so refresh it. Not awaited: the cached one shows meanwhile.
          void queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelProviderCatalog() });
        }
        await Promise.all([
          // Nothing here reads the model listing, so it is only marked stale for pickers to refetch on mount.
          queryClient.invalidateQueries({ queryKey: queryKeys.catalog.models(), refetchType: 'none' }),
          queryClient.invalidateQueries({ queryKey: queryKeys.settings.configuration() }),
        ]);
        refreshCapabilities?.();
        toaster?.showSuccess({ title: 'Models updated' });
        track(AnalyticsEvents.Settings.TENANT_MODELS_SAVED, { model_count: names.length });
      },
      onError: () => {
        // The list may have changed elsewhere. Not awaited, so the error shows without waiting on the gateway.
        void queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelProviders() });
      },
    },
    queryClient,
  );

  const loadError = providersQuery.isError
    ? getErrorMessage(providersQuery.error, 'Failed to load the model settings')
    : catalogQuery.isError
      ? getErrorMessage(catalogQuery.error, 'Failed to load models')
      : null;

  const saveSelection = async (names: string[]) => {
    await saveMutation.mutateAsync(names);
  };

  return {
    providers: tenantProviders ?? (providersQuery.isSuccess ? NO_PROVIDERS : undefined),
    accounts,
    selectedNames,
    // The catalog lists every gateway model and is slow, so saved models show without it. With nothing saved, the page
    // may list the catalog itself and has to wait.
    loading: enabled && (providersQuery.isPending || (tenantProviders?.length === 0 && catalogQuery.isPending)),
    loadError,
    saving: saveMutation.isPending,
    saveSelection,
  };
}
