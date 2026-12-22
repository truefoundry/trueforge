'use client';

import { useMemo, type ReactNode } from 'react';

import { cn } from '../../atoms/lib/cn.js';
import { AccordionContent, AccordionItem, AccordionRoot, AccordionTrigger } from '../../atoms/primitives/Accordion.js';
import { Icon } from '../../icons/Icon.js';
import {
  autoGridStyle,
  AutoModelRow,
  GUARD_TOOLTIP,
  PlainModelRow,
  ProviderLogo,
  TrashButton,
  type AutoColumnState,
  type ConfiguredModelRow,
} from './ConfiguredModelRows.js';
import { TierColumnHeaders } from './TierCells.js';

/** A provider card: its configured models plus the controls that differ between standalone and TrueFoundry mode. */
export type ConfiguredProviderGroup = {
  key: string;
  name: string;
  logo?: string | undefined;
  rows: readonly ConfiguredModelRow[];
  /** Controls beside the card's trigger (standalone: Connected, Edit, Remove); `inAuto` is true when a row is in Auto. */
  renderHeaderActions?: (args: { inAuto: boolean }) => ReactNode;
  /** Content under the rows (standalone: models still available to add). */
  renderFooter?: () => ReactNode;
};

type ConfiguredModelProvidersProps = {
  groups: readonly ConfiguredProviderGroup[];
  /** The model listing is still loading, so tiers and availability are unknown. */
  modelsLoading: boolean;
  busy: boolean;
  /**
   * Standalone blocks removing a model Auto uses; TrueFoundry leaves the trash enabled so the confirmation dialog
   * can explain that the server also drops it from Auto.
   */
  guardAutoRemoval: boolean;
  onRemoveModel: (args: { group: ConfiguredProviderGroup; row: ConfiguredModelRow }) => void;
  /** Auto routing columns, or null when Auto is off. */
  auto: AutoColumnState | null;
};

/**
 * Provider cards as open accordions, shared by standalone and TrueFoundry mode. While Auto routing is on, each model
 * row gains a Use-in-Auto switch and its tier coverage.
 */
const ConfiguredModelProviders = ({
  groups,
  modelsLoading,
  busy,
  guardAutoRemoval,
  onRemoveModel,
  auto,
}: ConfiguredModelProvidersProps) => {
  const allGroupKeys = useMemo(() => groups.map(group => group.key), [groups]);

  return (
    <AccordionRoot
      // Remount when the set of providers changes so a newly added account opens with the rest.
      key={allGroupKeys.join('\0')}
      type="multiple"
      defaultValue={allGroupKeys}
      className="flex flex-col gap-3 border-0"
    >
      {groups.map(group => {
        const inAuto = auto != null && group.rows.some(row => auto.selected.has(row.fullName));
        const headerActions = group.renderHeaderActions?.({ inAuto });

        return (
          <AccordionItem
            key={group.key}
            value={group.key}
            className="group grid grid-cols-[minmax(0,1fr)_auto] items-center overflow-hidden rounded-xl border border-border bg-card-bg"
          >
            <AccordionTrigger className={cn('justify-start gap-2.5 px-4 py-3', headerActions == null && 'col-span-2')}>
              <Icon
                name="chevron-down"
                size="0.875rem"
                aria-hidden
                className="shrink-0 -rotate-90 text-text-secondary transition-transform group-data-[open]:rotate-0"
              />
              <ProviderLogo logo={group.logo} name={group.name} />
              <span className="truncate text-base font-medium text-text-primary">{group.name}</span>
              <span className="text-xs text-text-secondary">{group.rows.length}</span>
            </AccordionTrigger>
            {headerActions == null ? null : (
              <div className="flex flex-wrap items-center gap-2.5 pr-4">{headerActions}</div>
            )}
            <AccordionContent className="col-span-2 px-4 pb-4">
              {/* The model table is its own bordered box inside the card; the first row drops its divider so it doesn't double the box border. */}
              <div className="overflow-x-auto rounded-lg border border-border [&>*:first-child]:border-t-0">
                {auto != null ? (
                  <div
                    className="grid min-w-fit items-center gap-x-3 px-4 py-2 text-xs uppercase tracking-[0.08em] text-text-secondary"
                    style={autoGridStyle}
                  >
                    <div>Model</div>
                    <div className="whitespace-nowrap text-center">Use in Auto</div>
                    <TierColumnHeaders />
                    <div />
                  </div>
                ) : null}

                {group.rows.map(row => {
                  const guarded = guardAutoRemoval && auto != null && auto.selected.has(row.fullName);
                  const trash = row.removable ? (
                    <TrashButton
                      label={`Remove ${row.label}`}
                      disabled={busy || guarded}
                      tooltip={guarded ? GUARD_TOOLTIP : undefined}
                      onClick={() => onRemoveModel({ group, row })}
                    />
                  ) : null;

                  if (auto != null) {
                    return (
                      <AutoModelRow
                        key={row.key}
                        row={row}
                        auto={auto}
                        modelsLoading={modelsLoading}
                        trash={trash ?? <div />}
                      />
                    );
                  }
                  return <PlainModelRow key={row.key} row={row} trash={trash} />;
                })}

                {group.renderFooter?.()}
              </div>
            </AccordionContent>
          </AccordionItem>
        );
      })}
    </AccordionRoot>
  );
};

export default ConfiguredModelProviders;
