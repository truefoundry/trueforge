'use client';

import { memo, useCallback, useMemo, useState, type ChangeEvent } from 'react';

import { MAX_AUTO_CANDIDATE_MODELS, MIN_AUTO_CANDIDATE_MODELS } from '../../atoms/draft/autoModel.js';
import { groupModelsByProvider, ProviderMark, type ProviderSection } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { modelMatchesQuery, normalizeModelSearchText } from '../../atoms/draft/modelSearch.js';
import { cn } from '../../atoms/lib/cn.js';
import { auiInputClass } from '../../atoms/lib/inputClasses.js';
import { Button } from '../../atoms/primitives/Button.js';
import { CenteredModal } from '../../atoms/primitives/CenteredModal.js';
import { Checkbox } from '../../atoms/primitives/Checkbox.js';
import { Tooltip } from '../../atoms/primitives/Tooltip.js';
import type { AutoRoutingCategory, ModelSelection } from '../../server/types.js';
import { AUTO_ROUTING_TIERS, tierCoverageCounts, tierLabel, uncoveredTiers } from './autoRoutingTiers.js';
import { TierCells, TierColumnHeaders } from './TierCells.js';

/** Why a model can't be ticked right now, shown in a tooltip on the row. */
export type PickerBlock = { title: string; text: string };

function formatTierList(tiers: readonly AutoRoutingCategory[]): string {
  return tiers.map(tierLabel).join(', ');
}

/** The validation line in the footer: what blocks Save, or empty when the selection is ready to save. */
function describeSelection({
  selectedCount,
  gaps,
  hasProblem,
  belowMinimum,
  action,
}: {
  selectedCount: number;
  gaps: readonly AutoRoutingCategory[];
  hasProblem: boolean;
  belowMinimum: boolean;
  /** What Save does, named in the hints about what blocks it. */
  action: string;
}): { text: string; warning: boolean } {
  if (selectedCount === 0) {
    return {
      text: `No models selected. Pick at least ${String(MIN_AUTO_CANDIDATE_MODELS)} to ${action}.`,
      warning: false,
    };
  }
  if (gaps.length > 0) {
    const many = gaps.length > 1;
    return {
      text: `${formatTierList(gaps)} ${many ? 'have' : 'has'} no model. Add a model that covers ${many ? 'them' : 'it'}.`,
      warning: true,
    };
  }
  if (hasProblem) return { text: `Remove the flagged models to ${action}.`, warning: false };
  if (belowMinimum) return { text: `Pick at least ${String(MIN_AUTO_CANDIDATE_MODELS)} to ${action}.`, warning: false };
  return { text: '', warning: false };
}

/** Model name, then one column per tier, shared by the header and every row so the columns line up. */
const GRID_STYLE = {
  gridTemplateColumns: `minmax(0,1fr) repeat(${AUTO_ROUTING_TIERS.length},4.5rem)`,
};

type AutoModelPickerModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listboxId: string;
  models: readonly ModelSelection[];
  /** The saved picks; the modal edits a copy and reports it back only when Save is pressed. */
  initialSelected: ReadonlySet<string>;
  /** The Auto switch is being turned on, so Save enables Auto together with the list; wording reflects that. */
  turningOn: boolean;
  /** Commits the chosen list via the API. The parent closes the modal; closing any other way discards the edits. */
  onApply: (candidateModels: string[]) => void;
};

/** The row's own reason for being unavailable, or null when Auto can route to it. */
function unsupportedBlock(model: ModelSelection): PickerBlock | null {
  const routing = model.properties.autoRouting;
  if (routing?.supported === true) return null;
  return {
    title: 'Not available for auto routing',
    text: routing?.unsupportedReason ?? 'Auto routing support is not reported for this model.',
  };
}

function isSupported(model: ModelSelection): boolean {
  return model.properties.autoRouting?.supported === true;
}

function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name);
}

/** Supported models first so Auto's choices lead, then locked ones; each run stays alphabetical by id. */
function sortProviderModels(models: readonly ModelSelection[]): ModelSelection[] {
  return [...models].sort((a, b) => {
    const supported = Number(isSupported(b)) - Number(isSupported(a));
    return supported !== 0 ? supported : a.id.localeCompare(b.id);
  });
}

type OptionProps = {
  model: ModelSelection;
  checked: boolean;
  limitBlock: PickerBlock | null;
  onToggle: (name: string) => void;
};

/** One model row. Memoized so ticking a model re-renders only the rows whose state changed. */
const Option = memo(({ model, checked, limitBlock, onToggle }: OptionProps) => {
  const routing = model.properties.autoRouting;
  const unsupported = unsupportedBlock(model);
  // A ticked row can always be unticked, even if the model has since stopped supporting Auto routing.
  const block = checked ? null : (unsupported ?? limitBlock);
  const categories = routing?.supported === true ? routing.categories : [];

  const row = (
    <button
      type="button"
      role="option"
      aria-selected={checked}
      aria-label={model.id}
      // Not `disabled`: the row must stay focusable so keyboard users can reach the tooltip's reason.
      aria-disabled={block != null || undefined}
      className={cn(
        'grid w-full items-center px-3.5 text-left text-sm text-text-primary focus-visible:bg-ghost-button-hover focus-visible:outline-none',
        block == null ? 'cursor-pointer hover:bg-ghost-button-hover' : 'cursor-not-allowed opacity-50',
      )}
      style={GRID_STYLE}
      onClick={() => {
        if (block == null) onToggle(model.name);
      }}
    >
      <span className="flex min-w-0 items-center gap-3">
        <Checkbox checked={checked} className="size-4.5 rounded-[0.3125rem]" />
        <span className="min-w-0 flex-1 truncate" title={model.id}>
          {model.id}
        </span>
      </span>
      {unsupported == null ? (
        <TierCells categories={categories} className="h-11" />
      ) : (
        <span
          className="h-11 content-center justify-self-center"
          style={{ gridColumn: `2 / span ${String(AUTO_ROUTING_TIERS.length)}` }}
        >
          <span className="rounded-full border border-text-secondary/30 px-2 py-px text-xs text-text-secondary">
            Not supported
          </span>
        </span>
      )}
    </button>
  );

  if (block == null) return row;
  // The tooltip hangs off a block wrapper so it lands at the pane's right edge, level with the row.
  return (
    <Tooltip
      side="right"
      interactive={false}
      triggerClassName="block w-full"
      className="w-[16.25rem] whitespace-normal rounded-lg bg-text-primary px-3 py-2.5 text-[0.8125rem] leading-[1.1875rem] text-primary-bg shadow-lg"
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
});
Option.displayName = 'AutoModelPickerOption';

type ProviderPaneSection = ProviderSection & { selectedCount: number };

/**
 * Two-pane picker for the models Auto may route to: providers on the left, that provider's models on the right laid
 * out against the four tiers. Supported models lead; models without Auto routing support stay listed but locked with
 * the reason on hover or focus. Ticks edit a local draft; Save commits the draft via the API (the parent closes the
 * modal), so closing any other way discards the edits. The modal is mounted only while open, so the draft resets from
 * the saved list each time.
 */
const AutoModelPickerModal = ({
  open,
  onOpenChange,
  listboxId,
  models,
  initialSelected,
  turningOn,
  onApply,
}: AutoModelPickerModalProps) => {
  const [query, setQuery] = useState('');
  // The provider the admin last clicked; null until then, when the default below is used instead.
  const [activeName, setActiveName] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(initialSelected));

  const toggle = useCallback(
    (name: string) =>
      setSelected(current => {
        const next = new Set(current);
        if (next.has(name)) next.delete(name);
        else next.add(name);
        return next;
      }),
    [],
  );

  const atLimit = selected.size >= MAX_AUTO_CANDIDATE_MODELS;
  const limitBlock: PickerBlock | null = atLimit
    ? {
        title: 'Model limit reached',
        text: `Auto can use at most ${String(MAX_AUTO_CANDIDATE_MODELS)} models. Remove one to add another.`,
      }
    : null;

  const handleSave = useCallback(() => {
    onApply([...selected]);
  }, [onApply, selected]);

  const modelsByName = useMemo(() => new Map(models.map(model => [model.name, model])), [models]);
  const categoriesList = useMemo(
    () =>
      [...selected].map(name => {
        const routing = modelsByName.get(name)?.properties.autoRouting;
        return routing?.supported === true ? routing.categories : [];
      }),
    [selected, modelsByName],
  );
  const gaps = uncoveredTiers(tierCoverageCounts(categoriesList));
  // A ticked name the admin can't see, or one that no longer supports Auto routing, would be refused by the server.
  const hasProblem = [...selected].some(name => modelsByName.get(name)?.properties.autoRouting?.supported !== true);
  const belowMinimum = selected.size < MIN_AUTO_CANDIDATE_MODELS;
  const status = describeSelection({
    selectedCount: selected.size,
    gaps,
    hasProblem,
    belowMinimum,
    action: turningOn ? 'turn on Auto' : 'update',
  });
  const canSave = !belowMinimum && !hasProblem && gaps.length === 0;

  const needle = normalizeModelSearchText(query);

  const sections = useMemo<ProviderPaneSection[]>(() => {
    const filtered = needle ? models.filter(model => modelMatchesQuery({ model, needle })) : models;
    return groupModelsByProvider([...filtered])
      .sort(byName)
      .map(section => ({
        ...section,
        models: sortProviderModels(section.models),
        // Count against the full catalog so a search never hides already-ticked models from the tally.
        selectedCount: models.filter(model => model.provider.name.trim() === section.name && selected.has(model.name))
          .length,
      }));
  }, [models, needle, selected]);

  const providerNames = sections.map(section => section.name);
  // Default to the provider that already holds a pick so the admin lands on their choices, else the first provider.
  const activeProvider =
    activeName != null && providerNames.includes(activeName)
      ? activeName
      : (sections.find(section => section.selectedCount > 0)?.name ?? providerNames[0] ?? null);
  const activeSection = sections.find(section => section.name === activeProvider);

  const totalSelected = selected.size;

  return (
    <CenteredModal
      open={open}
      onOpenChange={onOpenChange}
      title="Add models"
      aria-label="Add models"
      className="md:w-[min(56rem,calc(100%-3rem))] md:max-w-4xl"
      contentSized
      footer={
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-text-secondary text-xs">
              {totalSelected} of {MAX_AUTO_CANDIDATE_MODELS} selected
            </p>
            {status.text ? (
              <p role="status" className={cn('text-xs', status.warning ? 'text-warning-bg' : 'text-text-secondary')}>
                {status.text}
              </p>
            ) : null}
          </div>
          <Button.Primary type="button" disabled={!canSave} onClick={handleSave}>
            Save
          </Button.Primary>
        </div>
      }
    >
      <div className="border-b border-border p-2.5">
        <input
          type="search"
          value={query}
          onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
          placeholder="Search models"
          aria-label="Search models"
          className={auiInputClass('h-9')}
          autoFocus
        />
      </div>
      <div className="flex h-[min(28rem,calc(100dvh-16rem))] min-h-0 w-full">
        <div
          role="tablist"
          aria-label="Providers"
          className="bg-sidebar-bg flex w-56 shrink-0 flex-col overflow-y-auto border-r border-border p-1.5"
        >
          {sections.map(section => {
            const active = section.name === activeProvider;
            return (
              <button
                key={section.name}
                type="button"
                role="tab"
                aria-selected={active}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm',
                  active
                    ? 'bg-primary-button-bg/10 text-text-primary'
                    : 'text-text-primary hover:bg-ghost-button-hover',
                )}
                onClick={() => setActiveName(section.name)}
              >
                <ProviderMark logo={section.logo} label={section.name} className="size-4 shrink-0 text-[9px]" />
                <span className="min-w-0 flex-1 truncate">{section.name}</span>
                {section.selectedCount > 0 ? (
                  <span className="bg-primary-button-bg text-primary-button-text shrink-0 rounded-full px-1.5 py-px text-[0.6875rem]">
                    {section.selectedCount}
                  </span>
                ) : null}
              </button>
            );
          })}
          {sections.length === 0 ? (
            <p className="px-2 py-3 text-[0.8125rem] text-text-secondary">
              {models.length === 0 ? 'No models are available.' : 'No models match.'}
            </p>
          ) : null}
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            className="grid shrink-0 items-center border-b border-border px-3.5 py-2 text-[0.6875rem] uppercase tracking-[0.08em]"
            style={GRID_STYLE}
          >
            <div />
            <TierColumnHeaders />
          </div>
          <div
            id={listboxId}
            role="listbox"
            aria-multiselectable
            aria-label="Models Auto can choose from"
            className="min-h-0 flex-1 overflow-y-auto py-1.5"
          >
            {activeSection
              ? activeSection.models.map(model => (
                  <Option
                    key={model.name}
                    model={model}
                    checked={selected.has(model.name)}
                    limitBlock={limitBlock}
                    onToggle={toggle}
                  />
                ))
              : null}
          </div>
        </div>
      </div>
    </CenteredModal>
  );
};

export default AutoModelPickerModal;
