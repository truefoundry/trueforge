'use client';

import { memo, useCallback, useMemo, useState, type ChangeEvent } from 'react';

import { contextSublabel, ProviderMark } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { normalizeModelSearchText } from '../../atoms/draft/modelSearch.js';
import { cn } from '../../atoms/lib/cn.js';
import { auiInputClass } from '../../atoms/lib/inputClasses.js';
import { Button } from '../../atoms/primitives/Button.js';
import { CenteredModal } from '../../atoms/primitives/CenteredModal.js';
import { Checkbox } from '../../atoms/primitives/Checkbox.js';
import type { ModelEntry, ModelProviderCatalogEntry } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';

type TenantModelPickerModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listboxId: string;
  /** Gateway accounts and the models each one offers. */
  accounts: readonly ModelProviderCatalogEntry[];
  /** The saved `account/model` names; the modal edits a copy and saves it only on Save. */
  initialSelected: readonly string[];
  /** Saves the chosen names; a rejection is shown in the footer and keeps the modal open. */
  onSave: (names: string[]) => Promise<void>;
};

type PickerModel = {
  fullName: string;
  id: string;
  name: string;
  contextLength?: number;
  maxOutputTokens?: number;
};

type AccountSection = {
  name: string;
  logo?: string;
  models: PickerModel[];
  selectedCount: number;
};

function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name);
}

function modelLimits(model: ModelEntry): { contextLength?: number; maxOutputTokens?: number } {
  if (!('properties' in model) || model.properties == null || typeof model.properties !== 'object') return {};
  const properties = model.properties;
  const contextLength =
    'contextLength' in properties && typeof properties.contextLength === 'number'
      ? properties.contextLength
      : undefined;
  const maxOutputTokens =
    'maxOutputTokens' in properties && typeof properties.maxOutputTokens === 'number'
      ? properties.maxOutputTokens
      : undefined;
  return {
    ...(contextLength === undefined ? {} : { contextLength }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
  };
}

function toPickerModel({ account, model }: { account: string; model: ModelEntry }): PickerModel {
  return {
    fullName: `${account}/${model.name}`,
    id: model.id,
    name: model.name,
    ...modelLimits(model),
  };
}

function matchesNeedle({ model, account, needle }: { model: PickerModel; account: string; needle: string }): boolean {
  return (
    normalizeModelSearchText(model.name).includes(needle) ||
    normalizeModelSearchText(model.id).includes(needle) ||
    normalizeModelSearchText(account).includes(needle) ||
    normalizeModelSearchText(model.fullName).includes(needle)
  );
}

type OptionProps = {
  model: PickerModel;
  checked: boolean;
  onToggle: (name: string) => void;
};

/** One model row. Memoized so ticking a model re-renders only the rows whose state changed. */
const Option = memo(({ model, checked, onToggle }: OptionProps) => {
  const sublabel = contextSublabel({
    ...(model.contextLength === undefined ? {} : { contextLength: model.contextLength }),
    ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens }),
  });
  return (
    <button
      type="button"
      role="option"
      aria-selected={checked}
      aria-label={model.id}
      className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2 text-left text-sm text-text-primary hover:bg-ghost-button-hover focus-visible:bg-ghost-button-hover focus-visible:outline-none"
      onClick={() => onToggle(model.fullName)}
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
 * Two-pane picker for the models TrueForge may use: gateway accounts on the left, that account's models on the right.
 * Ticks edit a local draft that Save writes as the selection. The modal is mounted only while open, so the draft resets
 * from the saved list each time.
 */
const TenantModelPickerModal = ({
  open,
  onOpenChange,
  listboxId,
  accounts,
  initialSelected,
  onSave,
}: TenantModelPickerModalProps) => {
  const catalogNames = useMemo(() => {
    const names = new Set<string>();
    for (const account of accounts) {
      for (const model of account.models) names.add(`${account.name}/${model.name}`);
    }
    return names;
  }, [accounts]);
  // Selected models the gateway no longer lists are not in the catalog, so saving the draft drops them.
  const unavailableCount = useMemo(
    () => initialSelected.filter(name => !catalogNames.has(name)).length,
    [initialSelected, catalogNames],
  );
  const [query, setQuery] = useState('');
  const [activeName, setActiveName] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(initialSelected.filter(name => catalogNames.has(name))),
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
  const sections = useMemo<AccountSection[]>(() => {
    return [...accounts]
      .sort(byName)
      .map(account => {
        const models = account.models
          .map(model => toPickerModel({ account: account.name, model }))
          .filter(model => needle === '' || matchesNeedle({ model, account: account.name, needle }))
          .sort((a, b) => a.id.localeCompare(b.id));
        return {
          name: account.name,
          ...(account.logo === undefined ? {} : { logo: account.logo }),
          models,
          selectedCount: account.models.filter(model => selected.has(`${account.name}/${model.name}`)).length,
        };
      })
      .filter(section => needle === '' || section.models.length > 0 || section.selectedCount > 0);
  }, [accounts, needle, selected]);

  const providerNames = sections.map(section => section.name);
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
              {accounts.length === 0 ? 'No models are available.' : 'No models match.'}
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
                <Option key={model.fullName} model={model} checked={selected.has(model.fullName)} onToggle={toggle} />
              ))
            : null}
        </div>
      </div>
    </CenteredModal>
  );
};

export default TenantModelPickerModal;
