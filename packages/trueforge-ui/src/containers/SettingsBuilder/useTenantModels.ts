'use client';

import { useMutation, useQuery } from '@tanstack/react-query';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import {
  useOptionalConfigurationServer,
  useOptionalRefreshServerCapabilities,
  useOptionalServer,
} from '../../server/ServerContext.js';
import type { ModelSelection } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { useToasterOptional } from '../ToasterContainer.js';

const NO_MODELS: ModelSelection[] = [];

export type UseTenantModels = {
  /** False when the host exposes no configuration port; the other fields are then meaningless. */
  configurationAvailable: boolean;
  /** The saved allowed model names (account/model), undefined until the configuration loads. Empty allows every model. */
  allowedModels: string[] | undefined;
  /** Every model the caller can reach, including ones the allowed list excludes. */
  models: readonly ModelSelection[];
  /** The model listing loaded; until then (or after a failure) no saved name can be judged unavailable. */
  modelsReady: boolean;
  loading: boolean;
  /** Why the configuration or the model listing failed to load, or null. */
  loadError: string | null;
  saving: boolean;
  /** Replaces the allowed list; rejects with the server's reason so the caller can show it where the admin acted. */
  saveAllowedModels: (names: string[]) => Promise<void>;
};

/**
 * The tenant's allowed model list (TrueFoundry mode), where the platform owns the providers and an admin only picks
 * which of its models TrueForge may use. Shares the configuration cache with {@link useAutoModelRouting}, so a removal
 * that the server also applies to the Auto list shows up in both.
 */
export function useTenantModels({ enabled }: { enabled: boolean }): UseTenantModels {
  const server = useOptionalServer();
  const configuration = useOptionalConfigurationServer();
  const refreshCapabilities = useOptionalRefreshServerCapabilities();
  const queryClient = useServerQueryClient();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const active = enabled && configuration != null;

  const configurationQuery = useQuery(
    {
      queryKey: queryKeys.settings.configuration(),
      queryFn: () =>
        configuration == null
          ? Promise.reject(new Error('Configuration server is not configured.'))
          : configuration.getConfiguration(),
      enabled: active,
    },
    queryClient,
  );

  const modelsQuery = useQuery(
    {
      queryKey: queryKeys.settings.availableModels(),
      queryFn: () =>
        server == null
          ? Promise.reject(new Error('Server is not configured.'))
          : server.getModels({ includeDisallowed: true }),
      enabled: active && server != null,
    },
    queryClient,
  );

  const saveMutation = useMutation(
    {
      // Serialize with Auto routing saves so concurrent PATCHes cannot overwrite each other.
      scope: { id: 'tenant-configuration' },
      mutationFn: (names: string[]) =>
        configuration == null
          ? Promise.reject(new Error('Configuration server is not configured.'))
          : configuration.updateConfiguration({ allowedModels: names }),
      onSuccess: async (saved, names) => {
        queryClient.setQueryData(queryKeys.settings.configuration(), saved);
        // Pickers read the filtered list and Auto's availability depends on it, so both must refetch.
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.catalog.models() }),
          queryClient.invalidateQueries({ queryKey: queryKeys.settings.availableModels() }),
        ]);
        refreshCapabilities?.();
        toaster?.showSuccess({ title: 'Models updated' });
        track(AnalyticsEvents.Settings.TENANT_MODELS_SAVED, { model_count: names.length });
      },
    },
    queryClient,
  );

  const loadError = configurationQuery.isError
    ? getErrorMessage(configurationQuery.error, 'Failed to load the model settings')
    : modelsQuery.isError
      ? getErrorMessage(modelsQuery.error, 'Failed to load models')
      : null;

  const saveAllowedModels = async (names: string[]) => {
    await saveMutation.mutateAsync(names);
  };

  return {
    configurationAvailable: configuration != null,
    allowedModels: configurationQuery.data?.allowedModels,
    models: modelsQuery.data ?? NO_MODELS,
    modelsReady: modelsQuery.isSuccess,
    loading: active && (configurationQuery.isPending || modelsQuery.isPending),
    loadError,
    saving: saveMutation.isPending,
    saveAllowedModels,
  };
}
