'use client';

import { useEffect, useState } from 'react';

import { MAX_AUTO_CANDIDATE_MODELS, MIN_AUTO_CANDIDATE_MODELS } from '../../atoms/draft/autoModel.js';
import type { ModelEntry } from '../../server/types.js';
import { canSaveSelection, describeSelection, tierCoverageCounts, uncoveredTiers } from './autoRoutingTiers.js';
import type { AutoColumnState } from './ConfiguredModelRows.js';
import type { UseAutoModelRouting } from './useAutoModelRouting.js';

export type AutoTurnOnState = {
  selectedCount: number;
  status: { text: string; warning: boolean };
  canTurnOn: boolean;
  onTurnOn: () => void;
};

/**
 * The Auto columns and turn-on bar for a model list. While Auto is being turned on with no saved list, the picks live
 * in a local draft until "Turn on Auto" saves them together with the switch; otherwise each toggle saves on its own.
 * `active` is false where the host has no Auto settings, which hides both.
 */
export function useAutoSelection({
  auto,
  modelsByFullName,
  active,
  allowedNames,
  held = false,
}: {
  auto: UseAutoModelRouting;
  modelsByFullName: ReadonlyMap<string, ModelEntry>;
  active: boolean;
  /** When set, turn-on draft picks outside this set are dropped (e.g. after removing an allowed model). */
  allowedNames?: ReadonlySet<string> | undefined;
  /** Hold Use-in-Auto while another tenant write is in flight, so a queued save cannot use a stale candidate list. */
  held?: boolean;
}): { columns: AutoColumnState | null; turnOn: AutoTurnOnState | null } {
  const [draft, setDraft] = useState<string[] | null>(null);
  useEffect(() => {
    if (auto.turningOn) setDraft(prev => prev ?? [...(auto.routing?.candidateModels ?? [])]);
    else setDraft(null);
  }, [auto.turningOn, auto.routing]);

  // The names shown as "in Auto": the draft while turning on, the in-flight list while saving, else the saved list.
  const rawSelectedNames = auto.turningOn
    ? (draft ?? [])
    : (auto.pendingCandidateModels ?? auto.routing?.candidateModels ?? []);
  const selectedNames =
    auto.turningOn && allowedNames !== undefined
      ? rawSelectedNames.filter(name => allowedNames.has(name))
      : rawSelectedNames;

  const handleToggle = (fullName: string) => {
    if (held) return;
    if (auto.turningOn) {
      setDraft(prev => {
        const base = prev ?? [];
        return base.includes(fullName) ? base.filter(name => name !== fullName) : [...base, fullName];
      });
      return;
    }
    const current = auto.pendingCandidateModels ?? auto.routing?.candidateModels ?? [];
    auto.saveCandidates(
      current.includes(fullName) ? current.filter(name => name !== fullName) : [...current, fullName],
    );
  };

  const columns: AutoColumnState | null =
    active && auto.switchedOn
      ? {
          selected: new Set(selectedNames),
          turningOn: auto.turningOn,
          saving: auto.saving || held,
          atLimit: selectedNames.length >= MAX_AUTO_CANDIDATE_MODELS,
          onToggle: handleToggle,
        }
      : null;

  // The draft's validity: enough models, no flagged ones, and every tier covered.
  const gaps = uncoveredTiers(
    tierCoverageCounts(
      selectedNames.map(name => {
        const routing = modelsByFullName.get(name)?.properties?.autoRouting;
        return routing?.supported === true ? routing.categories : [];
      }),
    ),
  );
  const hasProblem = selectedNames.some(
    name => modelsByFullName.get(name)?.properties?.autoRouting?.supported !== true,
  );
  const status = describeSelection({
    selectedCount: selectedNames.length,
    gaps,
    hasProblem,
    belowMinimum: selectedNames.length < MIN_AUTO_CANDIDATE_MODELS,
    action: 'turn on Auto',
  });

  const turnOn: AutoTurnOnState | null =
    active && auto.configurationAvailable && auto.turningOn
      ? {
          selectedCount: selectedNames.length,
          status,
          canTurnOn: canSaveSelection({ selectedCount: selectedNames.length, gaps, hasProblem }),
          onTurnOn: () => auto.saveCandidates([...selectedNames]),
        }
      : null;

  return { columns, turnOn };
}
