'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { Skeleton } from '../../atoms/primitives/Skeleton.js';
import { Switch } from '../../atoms/primitives/Switch.js';
import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useOptionalConfigurationServer, useOptionalRefreshServerCapabilities } from '../../server/ServerContext.js';
import type { UpdateTenantConfigurationRequest } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { useToasterOptional } from '../ToasterContainer.js';
import AutoModelCandidateList from './AutoModelCandidateList.js';
import { AUTO_ROUTING_TIERS, tierLabel } from './autoRoutingTiers.js';
import { useDecisionModelServer, useDecisionModelsQuery } from './useDecisionModel.js';

const AUTO_ROUTING_DOCS_URL = 'https://trueforge.dev/models#auto-model-routing';

const TIER_LIST = new Intl.ListFormat('en', { type: 'disjunction' }).format(AUTO_ROUTING_TIERS.map(tierLabel));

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
  const decisionModelServer = useDecisionModelServer();
  const decisionModelsQuery = useDecisionModelsQuery(decisionModelServer);
  // Without a default decision model the server refuses to turn Auto on, so the switch waits for one.
  const missingDecisionModel =
    decisionModelServer !== null && decisionModelsQuery.data?.some(model => model.isDefault) === false;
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
  // A switch that is already on stays usable so it can be turned off.
  const switchLocked = missingDecisionModel && !switchedOn;

  const handleToggle = (next: boolean) => {
    if (next) {
      setTurningOn(true);
    } else if (turningOn) {
      setTurningOn(false);
      saveMutation.reset();
    } else {
      saveMutation.mutate({ enabled: false });
    }
  };
  const handleSaveModels = (candidateModels: string[]) => {
    saveMutation.mutate(turningOn ? { enabled: true, candidateModels } : { candidateModels });
  };

  return (
    <section aria-labelledby="auto-model-routing-heading" className="mt-8 first:mt-0">
      <h3 id="auto-model-routing-heading" className="text-xl font-semibold tracking-tight text-text-primary">
        Auto model routing
      </h3>
      <p className="mt-1 text-sm text-text-secondary">Choose which models Auto can route tasks to.</p>
      {errorMessage ? (
        <p className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
          {errorMessage}
        </p>
      ) : null}
      {configurationQuery.isPending ? (
        <Skeleton data-testid="auto-mode-setting-skeleton" className="mt-4 h-16 w-full rounded-xl" />
      ) : null}
      {enabled !== undefined ? (
        <div className="my-4 rounded-xl border border-border bg-card-bg">
          <div className="flex items-center justify-between gap-4 p-3">
            <div className="min-w-0">
              <h5 className="text-sm font-medium text-text-primary">Allow auto model routing</h5>
              <p className="mt-0.5 text-pretty text-xs text-text-secondary">
                {switchLocked
                  ? 'Set up a decision model above to turn on Auto.'
                  : switchedOn
                    ? `Each task is matched to a tier: ${TIER_LIST}. Auto picks a suitable model from the ones you select, so include at least one for every tier.`
                    : 'Intelligently picks a suitable model for each task.'}{' '}
                <a
                  href={AUTO_ROUTING_DOCS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 whitespace-nowrap text-primary-button-bg hover:underline"
                >
                  Learn more
                  <Icon name="external-link" className="size-3" />
                </a>
              </p>
            </div>
            <Switch
              checked={switchedOn}
              disabled={saveMutation.isPending || switchLocked}
              // Held while saving without dimming, so the switch doesn't flash.
              className={saveMutation.isPending ? 'disabled:opacity-100' : undefined}
              aria-label="Allow auto model routing"
              onCheckedChange={handleToggle}
            />
          </div>
          {switchedOn && routing ? (
            <AutoModelCandidateList
              // Restarts the draft when the saved list changes.
              key={JSON.stringify(routing.candidateModels)}
              candidateModels={routing.candidateModels}
              turningOn={turningOn}
              saving={saveMutation.isPending}
              onSave={handleSaveModels}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

export default AutoModeSetting;
