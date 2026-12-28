'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useOptionalConfigurationServer, useOptionalRefreshServerCapabilities } from '../../server/ServerContext.js';
import type { TenantAutoModelRouting, UpdateTenantConfigurationRequest } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { useToasterOptional } from '../ToasterContainer.js';

export type AutoModelRoutingChange = NonNullable<UpdateTenantConfigurationRequest['autoModelRouting']>;

export type UseAutoModelRouting = {
  /** False when the host exposes no configuration port; callers render nothing. Other fields are meaningful only when true. */
  configurationAvailable: boolean;
  /** The saved switch and candidate list, undefined until the configuration loads. */
  routing: TenantAutoModelRouting | undefined;
  /** The saved enabled value, following an in-flight toggle optimistically; undefined until loaded. */
  enabled: boolean | undefined;
  /** The switch shows on: saved-on, mid-save-on, or being turned on. */
  switchedOn: boolean;
  /** The switch was flipped on without a valid saved list, so the list is being built before it saves. */
  turningOn: boolean;
  /** The configuration is still loading (only meaningful while `configurationAvailable`). */
  loading: boolean;
  /** A save is in flight. */
  saving: boolean;
  /** The candidate list of an in-flight save, for optimistic display; undefined when idle or when the save omits it. */
  pendingCandidateModels: string[] | undefined;
  errorMessage: string | null;
  toggle: (next: boolean) => void;
  saveCandidates: (candidateModels: string[]) => void;
  cancelTurnOn: () => void;
};

/**
 * The tenant's Auto mode switch and candidate models, shared by the TrueFoundry picker and the standalone columns.
 * Auto can only be on with a valid list, so flipping it on with no saved list enters `turningOn`, where the caller
 * builds the list and saves it together with the switch. Once a list is saved, every candidate change saves on its own.
 */
export function useAutoModelRouting(): UseAutoModelRouting {
  const configuration = useOptionalConfigurationServer();
  const refreshCapabilities = useOptionalRefreshServerCapabilities();
  const queryClient = useServerQueryClient();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  // The switch was flipped on but not saved yet: it waits for a valid list.
  const [turningOn, setTurningOn] = useState(false);

  const configurationQuery = useQuery(
    {
      queryKey: queryKeys.settings.configuration(),
      queryFn: () =>
        configuration == null
          ? Promise.reject(new Error('Configuration server is not configured.'))
          : configuration.getConfiguration(),
      enabled: configuration != null,
    },
    queryClient,
  );

  const saveMutation = useMutation(
    {
      // Serialize with allowlist saves so concurrent PATCHes cannot overwrite each other.
      scope: { id: 'tenant-configuration' },
      mutationFn: (change: AutoModelRoutingChange) =>
        configuration == null
          ? Promise.reject(new Error('Configuration server is not configured.'))
          : configuration.updateConfiguration({ autoModelRouting: change }),
      onSuccess: (saved, change) => {
        queryClient.setQueryData(queryKeys.settings.configuration(), saved);
        // Auto's availability depends on this setting.
        refreshCapabilities?.();
        const { enabled, candidateModels } = saved.autoModelRouting;
        if (change.enabled !== undefined) {
          setTurningOn(false);
          toaster?.showSuccess({ title: enabled ? 'Auto model routing turned on' : 'Auto model routing turned off' });
          track(AnalyticsEvents.Settings.AUTO_MODE_TENANT_TOGGLED, { enabled });
        } else {
          toaster?.showSuccess({ title: 'Models updated' });
        }
        if (change.candidateModels !== undefined) {
          track(AnalyticsEvents.Settings.AUTO_MODE_CANDIDATE_MODELS_SAVED, { model_count: candidateModels.length });
        }
      },
      onError: (_error, change) => {
        // A saved list the server now refuses blocks a bare re-enable; drop into turn-on so the admin can fix the list.
        if (change.enabled === true && change.candidateModels === undefined) setTurningOn(true);
      },
    },
    queryClient,
  );

  const errorMessage = saveMutation.isError
    ? getErrorMessage(saveMutation.error, 'Failed to save the Auto mode setting')
    : configurationQuery.isError
      ? getErrorMessage(configurationQuery.error, 'Failed to load the Auto mode setting')
      : null;
  const routing = configurationQuery.data?.autoModelRouting;
  // The UI follows the click immediately; a failed save reverts to the saved value.
  const pendingEnabled = saveMutation.isPending ? saveMutation.variables.enabled : undefined;
  const enabled = pendingEnabled ?? routing?.enabled;
  const switchedOn = enabled === true || turningOn;
  const pendingCandidateModels = saveMutation.isPending ? saveMutation.variables.candidateModels : undefined;

  const toggle = (next: boolean) => {
    if (next) {
      // Re-enable directly when a candidate list was kept from before; otherwise build one before saving.
      if (routing != null && routing.candidateModels.length > 0) saveMutation.mutate({ enabled: true });
      else setTurningOn(true);
    } else if (turningOn) {
      setTurningOn(false);
      saveMutation.reset();
    } else {
      saveMutation.mutate({ enabled: false });
    }
  };
  const saveCandidates = (candidateModels: string[]) =>
    saveMutation.mutate(turningOn ? { enabled: true, candidateModels } : { candidateModels });
  const cancelTurnOn = () => {
    setTurningOn(false);
    saveMutation.reset();
  };

  return {
    configurationAvailable: configuration != null,
    routing,
    enabled,
    switchedOn,
    turningOn,
    loading: configurationQuery.isPending,
    saving: saveMutation.isPending,
    pendingCandidateModels,
    errorMessage,
    toggle,
    saveCandidates,
    cancelTurnOn,
  };
}
