'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { cn } from '../../atoms/lib/cn.js';
import { Button } from '../../atoms/primitives/Button.js';
import { Skeleton } from '../../atoms/primitives/Skeleton.js';
import { Spinner } from '../../atoms/primitives/Spinner.js';
import { Switch } from '../../atoms/primitives/Switch.js';
import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useOptionalConfigurationServer, useOptionalRefreshServerCapabilities } from '../../server/ServerContext.js';
import type { UpdateTenantConfigurationRequest } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { useToasterOptional } from '../ToasterContainer.js';
import AutoModelCandidateList from './AutoModelCandidateList.js';

type AutoModelRoutingChange = NonNullable<UpdateTenantConfigurationRequest['autoModelRouting']>;

/**
 * The tenant's Auto mode switch and candidate models. Auto can only be on with a valid list, so switching it on
 * only reveals the list; the switch is saved together with the list by Save. Renders nothing without a
 * configuration port.
 */
const AutoModeSetting = () => {
  const configuration = useOptionalConfigurationServer();
  const refreshCapabilities = useOptionalRefreshServerCapabilities();
  const queryClient = useServerQueryClient();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  // The switch was flipped on but not saved yet: it waits for a valid list.
  const [turningOn, setTurningOn] = useState(false);
  // The picker is opened by the switch flip or the Add Models button, and closed by Save or dismissal.
  const [pickerOpen, setPickerOpen] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);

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
    },
    queryClient,
  );

  if (!configuration) return null;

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

  const handleToggle = (next: boolean) => {
    if (next) {
      // Re-enable directly when a candidate list was kept from before; otherwise reveal the list to pick one.
      if (routing != null && routing.candidateModels.length > 0) {
        saveMutation.mutate({ enabled: true });
      } else {
        setTurningOn(true);
      }
    } else if (turningOn) {
      setTurningOn(false);
      setPickerOpen(false);
      saveMutation.reset();
    } else {
      saveMutation.mutate({ enabled: false });
    }
  };
  const handleSaveModels = (candidateModels: string[]) => {
    saveMutation.mutate(turningOn ? { enabled: true, candidateModels } : { candidateModels });
    setPickerOpen(false);
  };
  // Closing without saving returns focus to the button and, while turning on, puts the switch back.
  const handlePickerOpenChange = (open: boolean) => {
    setPickerOpen(open);
    if (open) return;
    addButtonRef.current?.focus();
    if (turningOn) {
      setTurningOn(false);
      saveMutation.reset();
    }
  };

  return (
    <>
      {errorMessage ? (
        <p className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
          {errorMessage}
        </p>
      ) : null}
      {configurationQuery.isPending ? (
        <Skeleton data-testid="auto-mode-setting-skeleton" className="mt-4 h-16 w-full rounded-xl" />
      ) : null}
      {enabled !== undefined ? (
        <div className="mt-4 rounded-xl border border-border bg-card-bg">
          <div
            className={cn(
              'flex items-start justify-between gap-4 px-4 py-3.5',
              switchedOn ? 'border-b border-border' : '',
            )}
          >
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex items-center gap-2.5">
                <span className="text-md font-semibold text-text-primary">Auto model routing</span>
                <Switch
                  size="md"
                  checked={switchedOn}
                  disabled={saveMutation.isPending}
                  // Held while saving without dimming, so the switch doesn't flash.
                  className="disabled:opacity-100"
                  aria-label="Auto model routing"
                  onCheckedChange={handleToggle}
                />
                {saveMutation.isPending ? <Spinner size={16} className="text-text-secondary" /> : null}
              </div>
              {switchedOn ? (
                <p className="text-xs text-text-secondary">
                  Each task is matched to a tier. Auto picks a model from the ones checked for that tier, so keep at
                  least one model in every tier.
                </p>
              ) : null}
            </div>
            {switchedOn ? (
              <Button.Primary
                ref={addButtonRef}
                type="button"
                aria-haspopup="dialog"
                disabled={saveMutation.isPending}
                onClick={() => setPickerOpen(true)}
              >
                <Icon name="plus" />
                Add Models
              </Button.Primary>
            ) : null}
          </div>
          {switchedOn && routing ? (
            <div className="p-4">
              <AutoModelCandidateList
                // Remounts the list so it reflects the newly saved candidates.
                key={JSON.stringify(routing.candidateModels)}
                candidateModels={routing.candidateModels}
                turningOn={turningOn}
                saving={saveMutation.isPending}
                pickerOpen={pickerOpen}
                onPickerOpenChange={handlePickerOpenChange}
                onSave={handleSaveModels}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
};

export default AutoModeSetting;
