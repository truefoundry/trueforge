'use client';

import { Skeleton } from '../../atoms/primitives/Skeleton.js';
import { Spinner } from '../../atoms/primitives/Spinner.js';
import { Switch } from '../../atoms/primitives/Switch.js';
import { Icon } from '../../icons/Icon.js';
import type { UseAutoModelRouting } from './useAutoModelRouting.js';
import { useDecisionModelServer, useDecisionModelsQuery } from './useDecisionModel.js';

/**
 * The Auto model routing switch row shared by standalone and TrueFoundry mode; renders nothing without a configuration
 * port. `turnOnBlockedReason` locks turning Auto on for a page-specific reason; an Auto that is already on can still be turned off.
 */
const AutoModelRoutingBanner = ({
  auto,
  turnOnBlockedReason,
}: {
  auto: UseAutoModelRouting;
  turnOnBlockedReason?: string | undefined;
}) => {
  const decisionModelServer = useDecisionModelServer();
  const decisionModelsQuery = useDecisionModelsQuery(decisionModelServer);
  // Without a default decision model the server refuses to turn Auto on, so the switch waits for one.
  const missingDecisionModel =
    decisionModelServer !== null && decisionModelsQuery.data?.some(model => model.isDefault) === false;
  const blockedReason = missingDecisionModel ? 'Set up a decision model below to turn on Auto.' : turnOnBlockedReason;
  // A switch that is already on stays usable so it can be turned off.
  const switchLocked = blockedReason !== undefined && !auto.switchedOn;

  if (!auto.configurationAvailable) return null;

  return (
    <div className="flex flex-col gap-3">
      {auto.errorMessage ? (
        <p className="rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
          {auto.errorMessage}
        </p>
      ) : null}
      {auto.loading ? <Skeleton data-testid="auto-mode-setting-skeleton" className="h-16 w-full rounded-xl" /> : null}
      {auto.enabled !== undefined ? (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card-bg px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Icon name="shuffle" size="1rem" className="shrink-0 text-text-secondary" aria-hidden />
            <span className="text-md font-semibold text-text-primary">Auto model routing</span>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="text-xs text-text-secondary">
              {switchLocked ? blockedReason : auto.switchedOn ? 'Auto routing enabled' : 'Auto routing disabled'}
            </span>
            <Switch
              size="md"
              checked={auto.switchedOn}
              disabled={auto.saving || switchLocked}
              // Held while saving without dimming, so the switch doesn't flash.
              className="disabled:opacity-100"
              aria-label="Auto model routing"
              onCheckedChange={auto.toggle}
            />
            {auto.saving ? <Spinner size={16} className="text-text-secondary" /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default AutoModelRoutingBanner;
