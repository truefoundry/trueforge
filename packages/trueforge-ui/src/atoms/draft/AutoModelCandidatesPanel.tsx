'use client';

import { useMemo, useState } from 'react';

import { AUTO_ROUTING_TIERS } from '../../containers/SettingsBuilder/autoRoutingTiers.js';
import { TierCells, TierColumnHeaders } from '../../containers/SettingsBuilder/TierCells.js';
import { Icon } from '../../icons/Icon.js';
import type { AutoRoutingCategory, ModelSelection } from '../../server/types.js';
import { cn } from '../lib/cn.js';
import { Button } from '../primitives/Button.js';
import { Checkbox } from '../primitives/Checkbox.js';
import { Tooltip } from '../primitives/Tooltip.js';
import {
  autoRoutingCategories,
  autoSelectionProblem,
  isAutoCandidate,
  MAX_AUTO_CANDIDATE_MODELS,
  removedAutoCandidates,
} from './autoModel.js';
import { displayModelLabel, groupModelsByProvider, type ProviderSection } from './DraftModelCatalogPanel.js';
import { modelMatchesQuery, normalizeModelSearchText } from './modelSearch.js';

export type AutoModelCandidatesPanelProps = {
  models: ModelSelection[];
  /** The candidates the agent routes among today; the checklist starts from them. */
  saved: string[];
  query: string;
  onApply: (candidateModels: string[]) => void;
  onCancel: () => void;
};

/** Why a model can't be ticked right now, shown in a tooltip on the row. */
type PickerBlock = { title: string; text: string };

function accountOf(modelName: string): string {
  const slash = modelName.lastIndexOf('/');
  return slash > 0 ? modelName.slice(0, slash) : modelName;
}

/** Model name, then one column per tier, shared by the header and every row so the columns line up. */
const GRID_STYLE = {
  gridTemplateColumns: `minmax(0,1fr) repeat(${AUTO_ROUTING_TIERS.length},4.5rem)`,
};

type CandidateRowProps = {
  name: string;
  label: string;
  /** Set for a saved candidate the workspace no longer offers, which has no tiers to show. */
  caption?: string;
  categories: readonly AutoRoutingCategory[];
  checked: boolean;
  /** Why an unticked row cannot be ticked; a ticked row can always be unticked. */
  block: PickerBlock | null;
  onToggle: () => void;
};

function CandidateRow({ name, label, caption, categories, checked, block, onToggle }: CandidateRowProps) {
  const blocked = !checked && block !== null;
  const row = (
    <button
      type="button"
      role="option"
      aria-selected={checked}
      aria-label={label}
      // Not `disabled`, so keyboard users can still reach the reason.
      aria-disabled={blocked || undefined}
      className={cn(
        'text-text-primary grid w-full items-center px-3 text-left text-sm focus-visible:bg-ghost-button-hover focus-visible:outline-none',
        blocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-ghost-button-hover',
      )}
      style={GRID_STYLE}
      onClick={() => {
        if (!blocked) onToggle();
      }}
    >
      <span className="flex min-w-0 items-center gap-3 py-1.5">
        <Checkbox checked={checked} className="size-4.5 rounded-[0.3125rem]" />
        <span className="min-w-0 flex-1">
          <span className="block truncate" title={name}>
            {label}
          </span>
          {caption === undefined ? null : <span className="text-warning-bg block truncate text-xs">{caption}</span>}
        </span>
      </span>
      {caption === undefined ? (
        <TierCells categories={categories} className="h-11" />
      ) : (
        <span
          className="h-11 content-center justify-self-center"
          style={{ gridColumn: `2 / span ${String(AUTO_ROUTING_TIERS.length)}` }}
        >
          <Icon name="triangle-exclamation" className="text-warning-bg size-4" aria-hidden />
        </span>
      )}
    </button>
  );
  if (!blocked) return row;
  return (
    <Tooltip
      side="top"
      interactive={false}
      triggerClassName="block w-full"
      className="bg-text-primary text-primary-bg w-[16.25rem] rounded-lg px-3 py-2.5 text-left text-[0.8125rem] leading-[1.1875rem] whitespace-normal shadow-lg"
      content={
        <>
          <span className="block font-semibold">{block.title}</span>
          <span className="block">{block.text}</span>
        </>
      }
    >
      <span className="block w-full">{row}</span>
    </Tooltip>
  );
}

type CandidateSection = { name: string; models: ModelSelection[]; removed: string[] };

/**
 * Files each removed candidate under its provider's heading, so rows read the same as the rest of the list. A
 * candidate the workspace has dropped entirely has no provider name, so its account (the name's prefix) stands in.
 */
function withRemovedRows({
  sections,
  removedRows,
  models,
}: {
  sections: ProviderSection[];
  removedRows: string[];
  models: readonly ModelSelection[];
}): CandidateSection[] {
  const result: CandidateSection[] = sections.map(section => ({
    name: section.name,
    models: section.models,
    removed: [],
  }));
  for (const name of removedRows) {
    // Model names are `account/model`, so any listed model of the same account shows what its provider is called.
    const sibling = models.find(model => accountOf(model.name) === accountOf(name));
    const heading = sibling === undefined ? accountOf(name) : sibling.provider.name.trim() || 'Other';
    const existing = result.find(section => section.name === heading);
    if (existing === undefined) result.unshift({ name: heading, models: [], removed: [name] });
    else existing.removed.push(name);
  }
  return result;
}

/**
 * The Auto view of the model picker: a checklist, grouped by provider, of the models Auto may route this agent
 * among. Models Auto cannot route to, or that settings do not enable for it, are left out.
 */
export function AutoModelCandidatesPanel({ models, saved, query, onApply, onCancel }: AutoModelCandidatesPanelProps) {
  const [selected, setSelected] = useState<string[]>(saved);
  const needle = normalizeModelSearchText(query);

  const removed = useMemo(
    () => new Set(removedAutoCandidates({ candidateModels: selected, models })),
    [selected, models],
  );
  const routable = useMemo(() => models.filter(isAutoCandidate), [models]);
  const removedRows = selected.filter(name => removed.has(name) && normalizeModelSearchText(name).includes(needle));
  const sections = withRemovedRows({
    sections: groupModelsByProvider(needle ? routable.filter(model => modelMatchesQuery({ model, needle })) : routable),
    removedRows,
    models,
  });
  const atLimit = selected.length >= MAX_AUTO_CANDIDATE_MODELS;
  const limitBlock: PickerBlock | null = atLimit
    ? {
        title: 'Model limit reached',
        text: `Auto can use at most ${String(MAX_AUTO_CANDIDATE_MODELS)} models. Remove one to add another.`,
      }
    : null;
  const problem = autoSelectionProblem({ candidateModels: selected, models });

  const toggle = (name: string) =>
    setSelected(previous => (previous.includes(name) ? previous.filter(item => item !== name) : [...previous, name]));

  return (
    <div className="flex min-h-0 min-w-0 flex-auto flex-col overflow-hidden">
      <div className="flex min-h-0 flex-auto flex-col overflow-y-auto">
        <div
          className="border-border text-text-secondary sticky top-0 z-10 grid items-center border-b bg-card-bg px-3 py-2 text-xs"
          style={GRID_STYLE}
        >
          <div />
          <TierColumnHeaders />
        </div>
        <div role="listbox" aria-label="Auto candidate models" aria-multiselectable className="flex flex-col py-1">
          {sections.map(section => (
            <div key={section.name} role="group" aria-label={section.name}>
              <div className="text-text-secondary truncate px-3 pt-2.5 pb-1 text-[0.6875rem] tracking-[0.08em] uppercase">
                {section.name}
              </div>
              {section.removed.map(name => (
                <CandidateRow
                  key={name}
                  name={name}
                  label={displayModelLabel(name)}
                  caption="No longer in workspace list"
                  categories={[]}
                  checked
                  block={null}
                  onToggle={() => toggle(name)}
                />
              ))}
              {section.models.map(model => (
                <CandidateRow
                  key={model.id || model.name}
                  name={model.name}
                  label={displayModelLabel(model.name)}
                  categories={autoRoutingCategories(model)}
                  checked={selected.includes(model.name)}
                  block={limitBlock}
                  onToggle={() => toggle(model.name)}
                />
              ))}
            </div>
          ))}
          {sections.length === 0 ? (
            <p className="text-text-secondary px-2 py-6 text-center text-sm" role="status">
              No models
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border px-3 py-2">
        <span className={cn('min-w-0 text-xs', problem === null ? 'text-text-secondary' : 'text-warning-bg')}>
          {`${String(selected.length)} of ${String(routable.length + removed.size)} selected`}
          {problem === null ? '' : ` · ${problem}`}
        </span>
        <span className="flex shrink-0 gap-2">
          <Button.Secondary type="button" size="large" onClick={onCancel}>
            Cancel
          </Button.Secondary>
          <Button.Primary type="button" size="large" disabled={problem !== null} onClick={() => onApply(selected)}>
            Apply
          </Button.Primary>
        </span>
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    AutoModelCandidatesPanel: typeof AutoModelCandidatesPanel;
  }
}
