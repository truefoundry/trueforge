'use client';

import { Button } from '../../atoms/primitives/Button.js';
import { Tooltip } from '../../atoms/primitives/Tooltip.js';
import { Icon } from '../../icons/Icon.js';
import type { ModelEntry, ModelProviderBase } from '../../server/types.js';
import { GUARD_TOOLTIP } from './ConfiguredModelRows.js';

type StandaloneProviderActionsProps = {
  provider: ModelProviderBase;
  /** A model of the provider is in Auto, so the provider can't be removed until Auto drops it. */
  inAuto: boolean;
  canDeleteProvider: boolean;
  busy: boolean;
  onEdit: (provider: ModelProviderBase) => void;
  onRemove: (provider: ModelProviderBase) => void;
};

/** Connected badge, Edit and Remove beside a standalone provider card's trigger. */
export const StandaloneProviderActions = ({
  provider,
  inAuto,
  canDeleteProvider,
  busy,
  onEdit,
  onRemove,
}: StandaloneProviderActionsProps) => (
  <>
    <span className="flex items-center gap-1.5 rounded-full border border-border bg-secondary-bg/40 px-2 py-0.5 text-xs font-medium text-success-bg">
      <span className="h-1.5 w-1.5 rounded-full bg-success-bg" />
      Connected
    </span>
    <Button.Secondary
      size="small"
      className="text-[0.8125rem]"
      type="button"
      aria-label={`Edit ${provider.name}`}
      title={`Edit ${provider.name}`}
      disabled={busy}
      onClick={() => onEdit(provider)}
    >
      <Icon name="pencil" className="size-3.5" />
      Edit
    </Button.Secondary>
    {canDeleteProvider ? (
      inAuto ? (
        <Tooltip content={GUARD_TOOLTIP} side="top" className="max-w-xs whitespace-normal">
          <span className="inline-flex">
            <Button.Secondary size="small" type="button" disabled>
              Remove
            </Button.Secondary>
          </span>
        </Tooltip>
      ) : (
        <Button.Secondary
          size="small"
          className="transition-colors hover:bg-failure-bg/10 hover:text-failure-bg"
          type="button"
          disabled={busy}
          onClick={() => onRemove(provider)}
        >
          Remove
        </Button.Secondary>
      )
    ) : null}
  </>
);

type AvailableModelsToAddProps = {
  provider: ModelProviderBase;
  /** Catalog models the provider does not have configured yet. */
  models: readonly ModelEntry[];
  busy: boolean;
  onAdd: (args: { provider: ModelProviderBase; model: ModelEntry }) => void;
};

/** The catalog models a standalone provider can still add, listed under its configured ones. */
export const AvailableModelsToAdd = ({ provider, models, busy, onAdd }: AvailableModelsToAddProps) =>
  models.length === 0 ? null : (
    <section>
      <div className="border-t border-border bg-secondary-bg/40 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-text-secondary">
        Available to add · {models.length}
      </div>
      {models.map(model => (
        <div
          key={model.id}
          className="flex min-h-12 items-center gap-3 border-t border-border px-4 py-2 text-sm text-text-primary"
        >
          <span className="min-w-0 flex-1 truncate" title={model.name}>
            {model.name}
          </span>
          <Button.Secondary size="small" type="button" disabled={busy} onClick={() => onAdd({ provider, model })}>
            Add
          </Button.Secondary>
        </div>
      ))}
    </section>
  );
