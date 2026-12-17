'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useId, useMemo } from 'react';

import { contextSublabel, displayModelLabel, ProviderMark } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { cn } from '../../atoms/lib/cn.js';
import { AccordionContent, AccordionItem, AccordionRoot, AccordionTrigger } from '../../atoms/primitives/Accordion.js';
import { Skeleton } from '../../atoms/primitives/Skeleton.js';
import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useOptionalServer } from '../../server/ServerContext.js';
import type { AutoRoutingCategory, ModelSelection } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import AutoModelPickerModal from './AutoModelPickerModal.js';
import { AUTO_ROUTING_TIERS, canSaveSelection, tierCoverageCounts, uncoveredTiers } from './autoRoutingTiers.js';
import { TierCells, TierColumnHeaders } from './TierCells.js';

/** Model name, one column per tier, then the remove button. Every row and the header share it so tiers line up. */
const GRID_CLASS = 'grid items-center px-4';
const GRID_STYLE = {
  gridTemplateColumns: `minmax(0,1fr) repeat(${AUTO_ROUTING_TIERS.length},minmax(0,6rem)) 2.5rem`,
};

type AutoModelCandidateListProps = {
  /** The saved full model names (account/model); empty until models are chosen. */
  candidateModels: string[];
  /** The Auto switch is being turned on, so the picker's Save enables Auto together with the list; wording reflects it. */
  turningOn: boolean;
  saving: boolean;
  /** Whether the picker is open; the parent owns it so its "Add Models" button and the switch can open it. */
  pickerOpen: boolean;
  /** Closing the picker any way other than Save (Escape, backdrop, cancel). */
  onPickerOpenChange: (open: boolean) => void;
  /** Commits a model list via the API (and enables Auto while turning on). */
  onSave: (candidateModels: string[]) => void;
};

type CandidateRow = {
  name: string;
  label: string;
  /** Provider display name, grouped under one accordion; account prefix when the model is hidden from the listing. */
  provider: string;
  logo?: string;
  categories: readonly AutoRoutingCategory[];
  contextLength?: number;
  maxOutputTokens?: number;
  /** Why the saved model can't be used; the server refuses a list that holds one. */
  problem: string | null;
};

type ProviderGroup = { provider: string; logo?: string; rows: CandidateRow[] };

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
    // Nothing is flagged until the listing loads, since every saved name would look hidden. Group by account prefix.
    const slash = name.indexOf('/');
    return {
      name,
      label: displayModelLabel(name),
      provider: slash > 0 ? name.slice(0, slash) : 'Other',
      categories: [],
      problem: listingKnown ? 'Not visible to you' : null,
    };
  }
  const routing = model.properties.autoRouting;
  return {
    name,
    label: model.id,
    provider: model.provider.name.trim() || 'Other',
    logo: model.provider.logo,
    categories: routing?.supported === true ? routing.categories : [],
    contextLength: model.properties.contextLength,
    maxOutputTokens: model.properties.maxOutputTokens,
    problem: routing?.supported === true ? null : 'Not available for auto routing',
  };
}

/** Group rows under their provider, preserving first-seen order so the accordion is stable across searches. */
function groupByProvider(rows: readonly CandidateRow[]): ProviderGroup[] {
  const groups: ProviderGroup[] = [];
  const byProvider = new Map<string, ProviderGroup>();
  for (const row of rows) {
    const existing = byProvider.get(row.provider);
    if (existing) {
      existing.rows.push(row);
      if (existing.logo === undefined && row.logo !== undefined) existing.logo = row.logo;
    } else {
      const group: ProviderGroup = { provider: row.provider, logo: row.logo, rows: [row] };
      byProvider.set(row.provider, group);
      groups.push(group);
    }
  }
  return groups;
}

/**
 * The saved models Auto may route to, grouped by provider against the four tiers. Editing and validation happen in
 * the picker, whose Save commits the list via the API; a row's trash removes that model with its own save. The list
 * reflects the saved state, so a new `key` remounts it whenever the saved list changes.
 */
const AutoModelCandidateList = ({
  candidateModels,
  turningOn,
  saving,
  pickerOpen,
  onPickerOpenChange,
  onSave,
}: AutoModelCandidateListProps) => {
  const server = useOptionalServer();
  const queryClient = useServerQueryClient();
  const listboxId = useId();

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
    () => candidateModels.map(name => toCandidateRow({ name, model: modelsByName.get(name), listingKnown })),
    [candidateModels, modelsByName, listingKnown],
  );
  const groups = useMemo(() => groupByProvider(rows), [rows]);
  // Read once by the accordion; every provider starts expanded.
  const allProviders = useMemo(() => [...new Set(rows.map(row => row.provider))], [rows]);

  const candidateSet = useMemo(() => new Set(candidateModels), [candidateModels]);

  // The trash saves the list without that model, so it must pass the same checks as the picker's Save; the server
  // refuses a list under the minimum or with an uncovered tier. A removal that would be refused is blocked here so
  // the admin fixes the list in the picker first. Until the listing loads we can't judge tiers, so allow it.
  const removableNames = useMemo(() => {
    const names = new Set<string>();
    if (!listingKnown) {
      for (const row of rows) names.add(row.name);
      return names;
    }
    for (const row of rows) {
      const remaining = rows.filter(item => item.name !== row.name);
      const ok = canSaveSelection({
        selectedCount: remaining.length,
        gaps: uncoveredTiers(tierCoverageCounts(remaining.map(item => item.categories))),
        hasProblem: remaining.some(item => item.problem !== null),
      });
      if (ok) names.add(row.name);
    }
    return names;
  }, [rows, listingKnown]);

  const handleRemove = useCallback(
    (name: string) => onSave(candidateModels.filter(item => item !== name)),
    [onSave, candidateModels],
  );

  if (modelsQuery.isPending) {
    return <Skeleton data-testid="auto-model-candidate-list-skeleton" className="h-40 w-full rounded-xl" />;
  }

  return (
    <div className="flex flex-col gap-3">
      {pickerOpen ? (
        <AutoModelPickerModal
          open
          onOpenChange={onPickerOpenChange}
          listboxId={listboxId}
          models={models}
          initialSelected={candidateSet}
          turningOn={turningOn}
          onApply={onSave}
        />
      ) : null}

      {modelsQuery.isError ? (
        <p className="text-xs text-failure-bg">{getErrorMessage(modelsQuery.error, 'Failed to load models')}</p>
      ) : null}

      {rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card-bg px-4 py-5 text-[0.8125rem] text-text-secondary">
          Add the models Auto may route to.
        </div>
      ) : (
        <AccordionRoot type="multiple" defaultValue={allProviders} className="flex flex-col gap-3">
          {groups.map(group => (
            <AccordionItem
              key={group.provider}
              value={group.provider}
              className="group overflow-hidden rounded-xl border border-border bg-card-bg"
            >
              <AccordionTrigger className="gap-2 px-4">
                <span className="flex min-w-0 items-center gap-2">
                  <Icon
                    name="chevron-down"
                    size="0.875rem"
                    aria-hidden
                    className="shrink-0 -rotate-90 text-text-secondary transition-transform group-data-[open]:rotate-0"
                  />
                  <ProviderMark logo={group.logo} label={group.provider} className="size-5" />
                  <span className="truncate text-sm font-medium text-text-primary">{group.provider}</span>
                  <span className="text-xs text-text-secondary">{group.rows.length}</span>
                </span>
              </AccordionTrigger>
              <AccordionContent className="border-t border-border px-0 pb-0 pt-0">
                <div
                  className={cn(GRID_CLASS, 'pb-2 pt-2 text-xs uppercase tracking-[0.08em] text-text-secondary')}
                  style={GRID_STYLE}
                >
                  <div>Model</div>
                  <TierColumnHeaders />
                  <div />
                </div>
                {group.rows.map(row => {
                  const sublabel = contextSublabel(row);
                  const removable = removableNames.has(row.name);
                  return (
                    <div
                      key={row.name}
                      className={cn(GRID_CLASS, 'min-h-14 border-t border-border')}
                      style={GRID_STYLE}
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <div className="truncate text-sm font-medium text-text-primary" title={row.name}>
                          {row.label}
                        </div>
                        {row.problem !== null ? (
                          <div className="truncate text-xs text-failure-bg">{row.problem}</div>
                        ) : sublabel !== null ? (
                          <div className="truncate text-xs text-text-secondary">{sublabel}</div>
                        ) : null}
                      </div>
                      <TierCells categories={row.categories} className="h-14" />
                      <button
                        type="button"
                        aria-label={`Remove ${row.name}`}
                        disabled={saving || !removable}
                        title={
                          removable
                            ? undefined
                            : 'Auto needs at least 3 models covering every tier. Edit the list in Add Models.'
                        }
                        className="inline-flex size-7 items-center justify-center justify-self-end rounded-md text-text-secondary hover:bg-ghost-button-hover hover:text-failure-bg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring disabled:opacity-50"
                        onClick={() => handleRemove(row.name)}
                      >
                        <Icon name="trash" size="0.8125rem" />
                      </button>
                    </div>
                  );
                })}
              </AccordionContent>
            </AccordionItem>
          ))}
        </AccordionRoot>
      )}
    </div>
  );
};

export default AutoModelCandidateList;
