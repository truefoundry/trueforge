'use client';

import { useRef, useState } from 'react';

import { cn } from '../../atoms/lib/cn.js';
import { Button } from '../../atoms/primitives/Button.js';
import { Skeleton } from '../../atoms/primitives/Skeleton.js';
import { Spinner } from '../../atoms/primitives/Spinner.js';
import { Switch } from '../../atoms/primitives/Switch.js';
import { Icon } from '../../icons/Icon.js';
import AutoModelCandidateList from './AutoModelCandidateList.js';
import { AUTO_ROUTING_TIERS, tierLabel } from './autoRoutingTiers.js';
import { useAutoModelRouting } from './useAutoModelRouting.js';
import { useDecisionModelServer, useDecisionModelsQuery } from './useDecisionModel.js';

const AUTO_ROUTING_DOCS_URL = 'https://trueforge.dev/models#auto-model-routing';

const TIER_LIST = new Intl.ListFormat('en', { type: 'disjunction' }).format(AUTO_ROUTING_TIERS.map(tierLabel));

/**
 * The tenant's Auto mode switch and candidate models (TrueFoundry mode). Auto can only be on with a valid list, so
 * switching it on only reveals the list; the switch is saved together with the list by the picker's Save. Renders
 * nothing without a configuration port.
 */
const AutoModeSetting = () => {
  const auto = useAutoModelRouting();
  const decisionModelServer = useDecisionModelServer();
  const decisionModelsQuery = useDecisionModelsQuery(decisionModelServer);
  // Without a default decision model the server refuses to turn Auto on, so the switch waits for one.
  const missingDecisionModel =
    decisionModelServer !== null && decisionModelsQuery.data?.some(model => model.isDefault) === false;
  // A switch that is already on stays usable so it can be turned off.
  const switchLocked = missingDecisionModel && !auto.switchedOn;
  // The picker is opened by the switch flip or the Add Models button, and closed by Save or dismissal.
  const [pickerOpen, setPickerOpen] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  // Save unmounts the open dialog, which fires its close event like a dismissal; this flag tells the two apart so a
  // committed save isn't rolled back by cancelTurnOn. A ref because the close event arrives before a re-render.
  const savedRef = useRef(false);

  if (!auto.available) return null;

  const handleSaveModels = (candidateModels: string[]) => {
    savedRef.current = true;
    auto.saveCandidates(candidateModels);
    setPickerOpen(false);
  };
  const handleOpenPicker = () => {
    savedRef.current = false;
    setPickerOpen(true);
  };
  // Closing returns focus to the button; a dismissal (not a Save) while turning on also puts the switch back.
  const handlePickerOpenChange = (open: boolean) => {
    setPickerOpen(open);
    if (open) return;
    addButtonRef.current?.focus();
    const saved = savedRef.current;
    savedRef.current = false;
    if (!saved && auto.turningOn) auto.cancelTurnOn();
  };

  return (
    <>
      {auto.errorMessage ? (
        <p className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
          {auto.errorMessage}
        </p>
      ) : null}
      {auto.loading ? (
        <Skeleton data-testid="auto-mode-setting-skeleton" className="mt-4 h-16 w-full rounded-xl" />
      ) : null}
      {auto.enabled !== undefined ? (
        <div className="mt-4 rounded-xl border border-border bg-card-bg">
          <div
            className={cn(
              'flex items-start justify-between gap-4 px-4 py-3.5',
              auto.switchedOn ? 'border-b border-border' : '',
            )}
          >
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex items-center gap-2.5">
                <span className="text-md font-semibold text-text-primary">Auto model routing</span>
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
              <p className="text-xs text-text-secondary">
                {switchLocked
                  ? 'Set up a decision model above to turn on Auto.'
                  : auto.switchedOn
                    ? `Each task is matched to a tier: ${TIER_LIST}. Auto picks a model from the ones checked for that tier, so keep at least one model in every tier.`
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
            {auto.switchedOn ? (
              <Button.Primary
                ref={addButtonRef}
                type="button"
                aria-haspopup="dialog"
                disabled={auto.saving}
                onClick={handleOpenPicker}
              >
                <Icon name="plus" />
                Add Models
              </Button.Primary>
            ) : null}
          </div>
          {auto.switchedOn && auto.routing ? (
            <div className="p-4">
              <AutoModelCandidateList
                // Remounts the list so it reflects the newly saved candidates.
                key={JSON.stringify(auto.routing.candidateModels)}
                candidateModels={auto.routing.candidateModels}
                turningOn={auto.turningOn}
                saving={auto.saving}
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
