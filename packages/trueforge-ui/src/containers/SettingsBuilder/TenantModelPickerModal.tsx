'use client';

import { memo, useCallback, useMemo, useState, type ChangeEvent } from 'react';

import {
  contextSublabel,
  groupModelsByProvider,
  ProviderMark,
  type ProviderSection,
} from '../../atoms/draft/DraftModelCatalogPanel.js';
import { modelMatchesQuery, normalizeModelSearchText } from '../../atoms/draft/modelSearch.js';
import { cn } from '../../atoms/lib/cn.js';
import { auiInputClass } from '../../atoms/lib/inputClasses.js';
import { Button } from '../../atoms/primitives/Button.js';
import { CenteredModal } from '../../atoms/primitives/CenteredModal.js';
import { Checkbox } from '../../atoms/primitives/Checkbox.js';
import type { ModelSelection } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';

type TenantModelPickerModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listboxId: string;
  /** Every model the caller can reach, including ones the allowed list does not hold yet. */
  models: readonly ModelSelection[];
  /** False while the model listing has not loaded yet, so saved names are not treated as unavailable. */
  modelsReady?: boolean;
  /** The saved allowed names; the modal edits a copy and saves it only on Save. */
  initialSelected: readonly string[];
  /** Saves the chosen names; a rejection is shown in the footer and keeps the modal open. */
  onSave: (names: string[]) => Promise<void>;
};

type ProviderPaneSection = ProviderSection & { selectedCount: number };

function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name);
}

type OptionProps = {
  model: ModelSelection;
  checked: boolean;
  onToggle: (name: string) => void;
};

/** One model row. Memoized so ticking a model re-renders only the rows whose state changed. */
const Option = memo(({ model, checked, onToggle }: OptionProps) => {
  const sublabel = contextSublabel({
    ...(model.properties.contextLength === undefined ? {} : { contextLength: model.properties.contextLength }),
    ...(model.properties.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.properties.maxOutputTokens }),
  });
  return (
    <button
      type="button"
      role="option"
      aria-selected={checked}
      aria-label={model.id}
      className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2 text-left text-sm text-text-primary hover:bg-ghost-button-hover focus-visible:bg-ghost-button-hover focus-visible:outline-none"
      onClick={() => onToggle(model.name)}
    >
      <Checkbox checked={checked} className="size-4.5 rounded-[0.3125rem]" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate" title={model.id}>
          {model.id}
        </span>
        {sublabel === null ? null : <span className="truncate text-xs text-text-secondary">{sublabel}</span>}
      </span>
    </button>
  );
});
Option.displayName = 'TenantModelPickerOption';

/**
 * Two-pane picker for the models TrueForge may use: providers on the left, that provider's models on the right.
 * Ticks edit a local draft that Save sends as the whole allowed list. The modal is mounted only while open, so the
 * draft resets from the saved list each time.
 */
const TenantModelPickerModal = ({
  open,
  onOpenChange,
  listboxId,
  models,
  modelsReady = true,
  initialSelected,
  onSave,
}: TenantModelPickerModalProps) => {
  const reachableNames = useMemo(() => new Set(models.map(model => model.name)), [models]);
  const unavailableCount = useMemo(
    () => (modelsReady ? initialSelected.filter(name => !reachableNames.has(name)).length : 0),
    [modelsReady, initialSelected, reachableNames],
  );
  const [query, setQuery] = useState('');
  // The provider the admin last clicked; null until then, when the default below is used instead.
  const [activeName, setActiveName] = useState<string | null>(null);
  // Drop names the platform no longer lists so the PATCH is not rejected with 400.
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(modelsReady ? initialSelected.filter(name => reachableNames.has(name)) : initialSelected),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = useCallback((name: string) => {
    setSelected(current => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave([...selected]);
      onOpenChange(false);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to save models'));
    } finally {
      setSaving(false);
    }
  };

  const needle = normalizeModelSearchText(query);
  const sections = useMemo<ProviderPaneSection[]>(() => {
    const filtered = needle ? models.filter(model => modelMatchesQuery({ model, needle })) : models;
    return groupModelsByProvider([...filtered])
      .sort(byName)
      .map(section => ({
        ...section,
        models: [...section.models].sort((a, b) => a.id.localeCompare(b.id)),
        // Count against the full listing so a search never hides already-ticked models from the tally.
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

  const unchanged =
    unavailableCount === 0 &&
    selected.size === initialSelected.length &&
    initialSelected.every(name => selected.has(name));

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
            <p className="text-xs text-text-secondary">{selected.size} selected</p>
            {unavailableCount > 0 ? (
              <p className="text-xs text-warning-bg">
                {unavailableCount} unavailable {unavailableCount === 1 ? 'model' : 'models'} will be removed on save.
              </p>
            ) : null}
            {error === null ? null : (
              <p role="alert" className="text-xs text-failure-bg">
                {error}
              </p>
            )}
          </div>
          <Button.Primary type="button" disabled={saving || unchanged} onClick={() => void handleSave()}>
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
                <ProviderMark logo={section.logo} label={section.name} className="size-4 shrink-0 text-[0.5625rem]" />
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
        <div
          id={listboxId}
          role="listbox"
          aria-multiselectable
          aria-label="Models TrueForge can use"
          className="min-h-0 min-w-0 flex-1 overflow-y-auto py-1.5"
        >
          {activeSection
            ? activeSection.models.map(model => (
                <Option key={model.name} model={model} checked={selected.has(model.name)} onToggle={toggle} />
              ))
            : null}
        </div>
      </div>
    </CenteredModal>
  );
};

export default TenantModelPickerModal;
