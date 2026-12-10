'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { MAX_AUTO_CANDIDATE_MODELS, MIN_AUTO_CANDIDATE_MODELS } from '../../atoms/draft/autoModel.js';
import { displayModelLabel } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { cn } from '../../atoms/lib/cn.js';
import { Button } from '../../atoms/primitives/Button.js';
import { Skeleton } from '../../atoms/primitives/Skeleton.js';
import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useOptionalServer } from '../../server/ServerContext.js';
import type { AutoRoutingCategory, ModelSelection } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import AutoModelPickerPopover, { type PickerBlock } from './AutoModelPickerPopover.js';
import { AUTO_ROUTING_TIERS, tierCoverageCounts, tierLabel, uncoveredTiers } from './autoRoutingTiers.js';
import { TierCells, TierColumnHeaders } from './TierCells.js';

/** Model name, one column per tier, then the remove button. Every row shares it so the tier columns line up. */
const GRID_CLASS = 'grid items-center px-6';
const GRID_STYLE = {
  gridTemplateColumns: `minmax(0,1fr) repeat(${AUTO_ROUTING_TIERS.length},minmax(0,7rem)) 2.5rem`,
};

type AutoModelCandidateListProps = {
  /** The saved full model names (account/model); empty until models are chosen. */
  candidateModels: string[];
  /** The Auto switch is flipped on but not saved: Save is always offered and turns Auto on with the list. */
  turningOn: boolean;
  saving: boolean;
  onSave: (candidateModels: string[]) => void;
};

type CandidateRow = {
  name: string;
  label: string;
  categories: readonly AutoRoutingCategory[];
  /** Why the saved model can't be used; the server refuses a list that holds one. */
  problem: { summary: string; detail: string } | null;
};

const MISSING_MODEL_PROBLEM = {
  summary: 'No longer available',
  detail: 'This model was removed, or you no longer have access to it. Remove it to update Auto.',
};

const UNSUPPORTED_MODEL_PROBLEM = {
  summary: 'Not available for auto routing',
  detail: "Auto can't route to this model. Remove it to update Auto.",
};

function sameSelection({ left, right }: { left: readonly string[]; right: readonly string[] }): boolean {
  return left.length === right.length && left.every(name => right.includes(name));
}

function toCandidateRow({
  name,
  model,
  listingKnown,
}: {
  name: string;
  model: ModelSelection | undefined;
  listingKnown: boolean;
}): CandidateRow {
  if (model === undefined) {
    // Nothing is flagged until the listing loads, since every saved name would look hidden.
    return {
      name,
      label: displayModelLabel(name),
      categories: [],
      problem: listingKnown ? MISSING_MODEL_PROBLEM : null,
    };
  }
  const routing = model.properties.autoRouting;
  return {
    name,
    label: model.id,
    categories: routing?.supported === true ? routing.categories : [],
    problem: routing?.supported === true ? null : UNSUPPORTED_MODEL_PROBLEM,
  };
}

function formatTierList(tiers: readonly AutoRoutingCategory[]): string {
  return tiers.map(tierLabel).join(', ');
}

/** The line beside the footer buttons: what is missing or blocks saving; empty when there is nothing to act on. */
function describeSelection({
  selectedCount,
  gaps,
  hasProblem,
  dirty,
  belowMinimum,
  action,
}: {
  selectedCount: number;
  gaps: readonly AutoRoutingCategory[];
  hasProblem: boolean;
  dirty: boolean;
  belowMinimum: boolean;
  /** What the footer button does, named in the hints about what blocks it. */
  action: string;
}): { text: string; warning: boolean } {
  if (selectedCount === 0) {
    return {
      text: `No models selected.${dirty ? ` Pick at least ${String(MIN_AUTO_CANDIDATE_MODELS)} to ${action}.` : ' With none selected, Auto stays unavailable.'}`,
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
  if (hasProblem && dirty) return { text: `Remove the flagged models to ${action}.`, warning: false };
  if (belowMinimum && dirty)
    return { text: `Pick at least ${String(MIN_AUTO_CANDIDATE_MODELS)} to ${action}.`, warning: false };
  return { text: '', warning: false };
}

/**
 * The models Auto may route to, laid out against the four tiers so gaps are visible. Each model's tiers come from
 * the server and are read-only. The draft stays local until saved; remount with a new `key` to reset it from the
 * saved list.
 */
const AutoModelCandidateList = ({ candidateModels, turningOn, saving, onSave }: AutoModelCandidateListProps) => {
  const server = useOptionalServer();
  const queryClient = useServerQueryClient();
  const listboxId = useId();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);

  const [selected, setSelected] = useState<string[]>(candidateModels);
  const [open, setOpen] = useState(false);

  const modelsQuery = useQuery(
    {
      queryKey: queryKeys.catalog.models(),
      queryFn: () => (server == null ? Promise.reject(new Error('Server is not configured.')) : server.getModels()),
      enabled: server != null,
    },
    queryClient,
  );

  const models = useMemo(() => modelsQuery.data ?? [], [modelsQuery.data]);
  const modelsByName = useMemo(() => new Map(models.map(model => [model.name, model])), [models]);
  const listingKnown = modelsQuery.isSuccess;

  const rows = useMemo(
    () => selected.map(name => toCandidateRow({ name, model: modelsByName.get(name), listingKnown })),
    [selected, modelsByName, listingKnown],
  );
  const counts = useMemo(() => tierCoverageCounts(rows.map(row => row.categories)), [rows]);
  const gaps = listingKnown ? uncoveredTiers(counts) : [];
  const hasProblem = rows.some(row => row.problem !== null);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  // While turning Auto on, even an unchanged list has to be saved to switch it on.
  const dirty = useMemo(
    () => turningOn || !sameSelection({ left: selected, right: candidateModels }),
    [turningOn, selected, candidateModels],
  );
  const atLimit = selected.length >= MAX_AUTO_CANDIDATE_MODELS;
  const belowMinimum = selected.length < MIN_AUTO_CANDIDATE_MODELS;
  const status = describeSelection({
    selectedCount: selected.length,
    gaps,
    hasProblem,
    dirty,
    belowMinimum,
    action: turningOn ? 'turn on Auto' : 'update',
  });
  // The server refuses a list with a tier no model serves, so Update waits for every tier to be covered.
  const canSave = !saving && !belowMinimum && !hasProblem && gaps.length === 0;

  const limitBlock = useMemo<PickerBlock | null>(
    () =>
      atLimit
        ? {
            title: 'Model limit reached',
            text: `Auto can use at most ${String(MAX_AUTO_CANDIDATE_MODELS)} models. Remove one to add another.`,
          }
        : null,
    [atLimit],
  );

  const toggle = useCallback(
    (name: string) =>
      setSelected(current => (current.includes(name) ? current.filter(item => item !== name) : [...current, name])),
    [],
  );
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const handleOutsidePress = (event: MouseEvent) => {
      if (event.target instanceof Node && pickerRef.current?.contains(event.target)) return;
      close();
    };
    document.addEventListener('mousedown', handleOutsidePress);
    return () => document.removeEventListener('mousedown', handleOutsidePress);
  }, [open, close]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Escape' || !open) return;
      // Closes only the picker; without this the settings dialog would close with it.
      event.stopPropagation();
      close();
      addButtonRef.current?.focus();
    },
    [open, close],
  );
  const handleSave = useCallback(() => onSave(selected), [onSave, selected]);

  if (modelsQuery.isPending) {
    return (
      <div className="border-t border-border p-6">
        <Skeleton data-testid="auto-model-candidate-list-skeleton" className="h-24 w-full rounded-md" />
      </div>
    );
  }

  return (
    <div className="border-t border-border" onKeyDown={handleKeyDown}>
      <div className={cn(GRID_CLASS, 'pb-2 pt-4 text-xs uppercase tracking-[0.08em]')} style={GRID_STYLE}>
        <div className="text-text-secondary">Model</div>
        <TierColumnHeaders />
        <div />
      </div>
      {rows.length === 0 ? (
        <p className="border-t border-border px-6 py-5 text-[0.8125rem] text-text-secondary">
          Add the models Auto may route to.
        </p>
      ) : null}
      {rows.map(row => {
        return (
          <div key={row.name} className={cn(GRID_CLASS, 'min-h-16 border-t border-border')} style={GRID_STYLE}>
            <div className="flex min-w-0 flex-col gap-0.5">
              <div className="truncate text-[0.9375rem] font-medium text-text-primary" title={row.name}>
                {row.label}
              </div>
              {row.problem !== null ? (
                <div className="truncate text-[0.8125rem] text-failure-bg">{row.problem.summary}</div>
              ) : null}
            </div>
            {row.problem !== null ? (
              <p
                className="text-[0.8125rem] text-text-secondary"
                style={{ gridColumn: `span ${String(AUTO_ROUTING_TIERS.length)}` }}
              >
                {row.problem.detail}
              </p>
            ) : (
              <TierCells categories={row.categories} className="h-16" />
            )}
            <button
              type="button"
              aria-label={`Remove ${row.name}`}
              disabled={saving}
              className="inline-flex size-7 items-center justify-center justify-self-end rounded-md text-text-secondary hover:bg-ghost-button-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring disabled:opacity-50"
              onClick={() => toggle(row.name)}
            >
              <Icon name="xmark" size="0.75rem" />
            </button>
          </div>
        );
      })}

      {listingKnown ? (
        <div
          className={cn(GRID_CLASS, 'min-h-12 border-t border-border bg-black/10 text-[0.8125rem]')}
          style={GRID_STYLE}
        >
          <div className="text-xs uppercase tracking-[0.08em] text-text-secondary">Coverage</div>
          {AUTO_ROUTING_TIERS.map((tier, index) => {
            const count = counts[index] ?? 0;
            return (
              <div key={tier} className={cn('text-center', count > 0 ? 'text-text-secondary' : 'text-warning-bg')}>
                {count > 0 ? `${String(count)} model${count > 1 ? 's' : ''}` : 'No model'}
              </div>
            );
          })}
          <div />
        </div>
      ) : null}

      {modelsQuery.isError ? (
        <p className="border-t border-border px-6 py-3 text-xs text-failure-bg">
          {getErrorMessage(modelsQuery.error, 'Failed to load models')}
        </p>
      ) : null}

      <div className="flex items-center justify-between gap-4 border-t border-border px-6 py-3.5">
        <div ref={pickerRef} className="relative">
          <Button.Secondary
            ref={addButtonRef}
            size="small"
            type="button"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listboxId : undefined}
            disabled={saving}
            onClick={() => setOpen(current => !current)}
          >
            <Icon name="plus" />
            Add models
          </Button.Secondary>
          {open ? (
            <AutoModelPickerPopover
              listboxId={listboxId}
              models={models}
              selected={selectedSet}
              limitBlock={limitBlock}
              onToggle={toggle}
            />
          ) : null}
        </div>
        <div className="flex min-w-0 items-center justify-end gap-3">
          <p
            role="status"
            className={cn('text-right text-[0.8125rem]', status.warning ? 'text-warning-bg' : 'text-text-secondary')}
          >
            {status.text}
          </p>
          {dirty ? (
            <Button.Primary size="small" type="button" disabled={!canSave} onClick={handleSave}>
              {turningOn ? 'Save' : 'Update'}
            </Button.Primary>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default AutoModelCandidateList;
