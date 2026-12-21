'use client';

import type { ReactNode } from 'react';

import { MAX_AUTO_CANDIDATE_MODELS } from '../../atoms/draft/autoModel.js';
import { ModelWarningMark } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { cn } from '../../atoms/lib/cn.js';
import { CatalogLogo } from '../../atoms/primitives/CatalogLogo.js';
import { Switch } from '../../atoms/primitives/Switch.js';
import { Tooltip } from '../../atoms/primitives/Tooltip.js';
import { Icon } from '../../icons/Icon.js';
import type { AutoRoutingCategory } from '../../server/types.js';
import { AUTO_ROUTING_TIERS } from './autoRoutingTiers.js';
import { TierCells } from './TierCells.js';

/** One configured model, already resolved against the model listing so rows render without knowing the mode. */
export type ConfiguredModelRow = {
  key: string;
  /** `account/model`: the name Auto's candidate list and the configuration PATCH use. */
  fullName: string;
  label: string;
  sublabel: string | null;
  categories: readonly AutoRoutingCategory[];
  /** Why Auto can't route to the model; undefined when it can (or tiers aren't loaded yet). */
  unsupportedReason?: string;
  /** Set when the platform no longer lists the model: Auto controls lock but the row can still be removed. */
  unavailableReason?: string;
  /** Whether the trash button is offered. */
  removable: boolean;
};

/** Auto routing column state while the switch is on (or being turned on); null renders the plain list. */
export type AutoColumnState = {
  /** Effective in-Auto names: the saved list, an optimistic in-flight list, or the draft while turning on. */
  selected: ReadonlySet<string>;
  /** Being turned on: toggles edit a draft instead of saving each change. */
  turningOn: boolean;
  /** A save is in flight: toggles are held. */
  saving: boolean;
  /** The list is at the model cap, so a model not already in it can't be added. */
  atLimit: boolean;
  /** Flip a model's membership (an immediate save when Auto is on, a draft edit while turning on). */
  onToggle: (fullName: string) => void;
};

export const GUARD_TOOLTIP = 'Disable Auto first to remove this model';
const LIMIT_TOOLTIP = `Auto can use at most ${String(MAX_AUTO_CANDIDATE_MODELS)} models. Remove one to add another.`;

/** Model name, Use-in-Auto switch, one cell per tier, then the trash button. Header and rows share it so columns line up. */
export const autoGridStyle = {
  gridTemplateColumns: `minmax(10rem,1fr) 6.5rem repeat(${AUTO_ROUTING_TIERS.length},4.5rem) 2.5rem`,
};

export function ProviderLogo({ logo, name }: { logo?: string | undefined; name: string }) {
  return (
    <span
      className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary-bg text-text-primary"
      aria-hidden
    >
      {logo ? <CatalogLogo src={logo} alt={name} className="size-4.5" /> : <Icon name="cpu" className="size-4.5" />}
    </span>
  );
}

export function TrashButton({
  label,
  disabled,
  tooltip,
  onClick,
}: {
  label: string;
  disabled: boolean;
  tooltip?: string | undefined;
  onClick: () => void;
}) {
  const button = (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-ghost-button-hover hover:text-failure-bg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring disabled:opacity-50"
      onClick={onClick}
    >
      <Icon name="trash" className="size-3.5" />
    </button>
  );
  // Stretch to the row height so a Tooltip wrapper cannot pull the icon off the vertical center.
  return (
    <div className="flex items-center justify-end self-stretch">
      {tooltip === undefined ? (
        button
      ) : (
        <Tooltip content={tooltip} side="right" className="max-w-xs whitespace-normal">
          <span className="inline-flex">{button}</span>
        </Tooltip>
      )}
    </div>
  );
}

/** The model name with its status line: unavailable first, then (only while Auto is on) why Auto can't use it, else its limits. */
function ModelRowLabel({ row, showAutoStatus }: { row: ConfiguredModelRow; showAutoStatus: boolean }) {
  const unsupportedReason = showAutoStatus ? row.unsupportedReason : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-sm font-medium text-text-primary" title={row.fullName}>
          {row.label}
        </span>
        {unsupportedReason !== undefined ? <ModelWarningMark warning={unsupportedReason} /> : null}
      </div>
      {row.unavailableReason !== undefined ? (
        <span className="flex min-w-0 items-center gap-1 text-xs text-warning-bg">
          <Icon name="triangle-exclamation" className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{row.unavailableReason}</span>
        </span>
      ) : unsupportedReason !== undefined ? (
        <span className="truncate text-xs text-text-secondary">{unsupportedReason}</span>
      ) : row.sublabel !== null ? (
        <span className="truncate text-xs text-text-secondary">{row.sublabel}</span>
      ) : null}
    </div>
  );
}

/** A configured model while Auto is off: name, limits and the trash button. */
export function PlainModelRow({ row, trash }: { row: ConfiguredModelRow; trash: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-3 border-t border-border px-4 py-2">
      <div className="min-w-0 flex-1">
        <ModelRowLabel row={row} showAutoStatus={false} />
      </div>
      {trash}
    </div>
  );
}

/** One configured model, with the Use-in-Auto switch and tier cells while Auto is on. */
export function AutoModelRow({
  row,
  auto,
  modelsLoading,
  trash,
}: {
  row: ConfiguredModelRow;
  auto: AutoColumnState;
  modelsLoading: boolean;
  trash: ReactNode;
}) {
  const inAuto = auto.selected.has(row.fullName);
  const unavailable = row.unavailableReason !== undefined;
  const unsupported = !inAuto && row.unsupportedReason !== undefined;
  const atLimitBlocked = !inAuto && auto.atLimit;
  // An unavailable model can't be routed to, so it leaves Auto only by being removed.
  const disabled = auto.saving || modelsLoading || unsupported || atLimitBlocked || unavailable;
  const hint = atLimitBlocked && !unsupported && !unavailable ? LIMIT_TOOLTIP : undefined;

  const toggle = (
    <Switch
      size="sm"
      checked={inAuto}
      disabled={disabled}
      aria-label={`Use ${row.fullName} in Auto`}
      onCheckedChange={() => auto.onToggle(row.fullName)}
    />
  );

  return (
    <div className="grid min-h-14 min-w-fit items-center gap-x-3 border-t border-border px-4" style={autoGridStyle}>
      <ModelRowLabel row={row} showAutoStatus />
      <div className="flex items-center justify-center">
        {hint !== undefined ? (
          <Tooltip content={hint} side="top" className="max-w-xs whitespace-normal">
            <span className="inline-flex">{toggle}</span>
          </Tooltip>
        ) : (
          toggle
        )}
      </div>
      <TierCells categories={row.categories} className={cn('h-14', unavailable && 'opacity-40')} />
      {trash}
    </div>
  );
}
