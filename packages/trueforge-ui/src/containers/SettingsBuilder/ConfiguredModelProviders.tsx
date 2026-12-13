'use client';

import { useMemo } from 'react';

import { MAX_AUTO_CANDIDATE_MODELS } from '../../atoms/draft/autoModel.js';
import { contextSublabel, ModelWarningMark } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { AccordionContent, AccordionItem, AccordionRoot, AccordionTrigger } from '../../atoms/primitives/Accordion.js';
import { Button } from '../../atoms/primitives/Button.js';
import { CatalogLogo } from '../../atoms/primitives/CatalogLogo.js';
import { Switch } from '../../atoms/primitives/Switch.js';
import { Tooltip } from '../../atoms/primitives/Tooltip.js';
import { Icon } from '../../icons/Icon.js';
import type { AutoRoutingCategory, ModelEntry, ModelProviderBase, ModelSelection } from '../../server/types.js';
import { AUTO_ROUTING_TIERS } from './autoRoutingTiers.js';
import { TierCells, TierColumnHeaders } from './TierCells.js';

/** The models Auto routes among are named `account/model`; the same key the candidate list and PATCH use. */
function fullModelName({ provider, model }: { provider: ModelProviderBase; model: ModelEntry }): string {
  return `${provider.name}/${model.name}`;
}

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

type ConfiguredModelProvidersProps = {
  providers: readonly ModelProviderBase[];
  /** The model catalog (`getModels`), for per-model tiers and the context sublabel. */
  models: readonly ModelSelection[];
  modelsLoading: boolean;
  logos: Record<string, string>;
  catalogModelsByType: ReadonlyMap<string, ModelEntry[]>;
  canDeleteProvider: boolean;
  busy: boolean;
  onEditProvider: (provider: ModelProviderBase) => void;
  onRemoveProvider: (provider: ModelProviderBase) => void;
  onRemoveModel: (args: { provider: ModelProviderBase; model: ModelEntry }) => void;
  onAddModel: (args: { provider: ModelProviderBase; model: ModelEntry }) => void;
  /** Auto routing columns, or null when Auto is off. */
  auto: AutoColumnState | null;
};

const GUARD_TOOLTIP = 'Disable Auto first to remove this model';
const LIMIT_TOOLTIP = `Auto can use at most ${String(MAX_AUTO_CANDIDATE_MODELS)} models. Remove one to add another.`;

/** Model name, Use-in-Auto switch, one cell per tier, then the trash button. Header and rows share it so columns line up. */
const autoGridStyle = {
  gridTemplateColumns: `minmax(0,1fr) 5rem repeat(${AUTO_ROUTING_TIERS.length},4.5rem) 2.5rem`,
};

function ProviderLogo({ logo, name }: { logo?: string; name: string }) {
  return (
    <span
      className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary-bg text-text-primary"
      aria-hidden
    >
      {logo ? <CatalogLogo src={logo} alt={name} className="size-4.5" /> : <Icon name="cpu" className="size-4.5" />}
    </span>
  );
}

function TrashButton({
  label,
  disabled,
  tooltip,
  onClick,
}: {
  label: string;
  disabled: boolean;
  tooltip?: string;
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

type RowModel = {
  model: ModelEntry;
  fullName: string;
  sublabel: string | null;
  categories: readonly AutoRoutingCategory[];
  /** Why Auto can't route to the model, or undefined when it can (or tiers aren't loaded yet). */
  unsupportedReason?: string;
};

function toRowModel({
  provider,
  model,
  selection,
  modelsLoading,
}: {
  provider: ModelProviderBase;
  model: ModelEntry;
  selection: ModelSelection | undefined;
  modelsLoading: boolean;
}): RowModel {
  const routing = selection?.properties.autoRouting;
  const supported = routing?.supported === true;
  return {
    model,
    fullName: fullModelName({ provider, model }),
    sublabel: contextSublabel({
      contextLength: selection?.properties.contextLength,
      maxOutputTokens: selection?.properties.maxOutputTokens,
    }),
    categories: supported ? routing.categories : [],
    // While the catalog loads tiers are unknown, so nothing is flagged as unsupported yet.
    unsupportedReason: modelsLoading
      ? undefined
      : routing?.supported === false
        ? routing.unsupportedReason
        : supported
          ? undefined
          : 'Auto routing is not available for this model.',
  };
}

/** One configured model, with the Use-in-Auto switch and tier cells while Auto is on. */
function AutoModelRow({
  row,
  auto,
  modelsLoading,
  trash,
}: {
  row: RowModel;
  auto: AutoColumnState;
  modelsLoading: boolean;
  trash: React.ReactNode;
}) {
  const inAuto = auto.selected.has(row.fullName);
  const unsupported = !inAuto && row.unsupportedReason !== undefined;
  const atLimitBlocked = !inAuto && auto.atLimit;
  const disabled = auto.saving || modelsLoading || unsupported || atLimitBlocked;
  const hint = atLimitBlocked && !unsupported ? LIMIT_TOOLTIP : undefined;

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
    <div className="grid min-h-14 items-center gap-x-3 border-t border-border px-4" style={autoGridStyle}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium text-text-primary" title={row.fullName}>
            {row.model.name}
          </span>
          {row.unsupportedReason !== undefined ? <ModelWarningMark warning={row.unsupportedReason} /> : null}
        </div>
        {row.unsupportedReason !== undefined ? (
          <span className="truncate text-xs text-text-secondary">{row.unsupportedReason}</span>
        ) : row.sublabel !== null ? (
          <span className="truncate text-xs text-text-secondary">{row.sublabel}</span>
        ) : null}
      </div>
      <div className="flex items-center justify-center">
        {hint !== undefined ? (
          <Tooltip content={hint} side="top" className="max-w-xs whitespace-normal">
            <span className="inline-flex">{toggle}</span>
          </Tooltip>
        ) : (
          toggle
        )}
      </div>
      <TierCells categories={row.categories} className="h-14" />
      {trash ?? <div />}
    </div>
  );
}

/**
 * The deployment's configured model providers as open accordion cards. Each provider's header carries the Connected
 * badge, Edit and Remove beside its trigger; the body lists the provider's models and the models available to add.
 * While Auto routing is on, each model row gains a Use-in-Auto switch and its tier coverage, and deletions that would
 * break the saved Auto list are blocked.
 */
const ConfiguredModelProviders = ({
  providers,
  models,
  modelsLoading,
  logos,
  catalogModelsByType,
  canDeleteProvider,
  busy,
  onEditProvider,
  onRemoveProvider,
  onRemoveModel,
  onAddModel,
  auto,
}: ConfiguredModelProvidersProps) => {
  const modelsByFullName = useMemo(() => new Map(models.map(model => [model.name, model])), [models]);
  const allProviderIds = useMemo(() => providers.map(provider => provider.id), [providers]);

  return (
    <AccordionRoot type="multiple" defaultValue={allProviderIds} className="flex flex-col gap-3 border-0">
      {providers.map(provider => {
        const catalogModels = catalogModelsByType.get(provider.type) ?? [];
        const configuredIds = new Set(provider.models.map(model => model.id));
        const availableModels = catalogModels.filter(model => !configuredIds.has(model.id));
        const providerInAuto =
          auto != null && provider.models.some(model => auto.selected.has(fullModelName({ provider, model })));

        return (
          <AccordionItem
            key={provider.id}
            value={provider.id}
            className="group grid grid-cols-[minmax(0,1fr)_auto] items-center overflow-hidden rounded-xl border border-border bg-card-bg"
          >
            <AccordionTrigger className="justify-start gap-2.5 px-4 py-3">
              <Icon
                name="chevron-down"
                size="0.875rem"
                aria-hidden
                className="shrink-0 -rotate-90 text-text-secondary transition-transform group-data-[open]:rotate-0"
              />
              <ProviderLogo logo={logos[provider.name]} name={provider.name} />
              <span className="truncate text-base font-medium text-text-primary">{provider.name}</span>
              <span className="text-xs text-text-secondary">{provider.models.length}</span>
            </AccordionTrigger>
            <div className="flex flex-wrap items-center gap-2.5 pr-4">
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
                onClick={() => onEditProvider(provider)}
              >
                <Icon name="pencil" className="size-3.5" />
                Edit
              </Button.Secondary>
              {canDeleteProvider ? (
                providerInAuto ? (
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
                    onClick={() => onRemoveProvider(provider)}
                  >
                    Remove
                  </Button.Secondary>
                )
              ) : null}
            </div>
            <AccordionContent className="col-span-2 border-t border-border p-0">
              {auto != null ? (
                <div
                  className="grid items-center gap-x-3 px-4 py-2 text-xs uppercase tracking-[0.08em] text-text-secondary"
                  style={autoGridStyle}
                >
                  <div>Model</div>
                  <div className="text-center">Use in Auto</div>
                  <TierColumnHeaders />
                  <div />
                </div>
              ) : null}

              {provider.models.map(model => {
                const canRemove = provider.models.length > 1 || canDeleteProvider;
                const guarded = auto != null && auto.selected.has(fullModelName({ provider, model }));
                const trash = canRemove ? (
                  <TrashButton
                    label={`Remove ${model.name}`}
                    disabled={busy || guarded}
                    tooltip={guarded ? GUARD_TOOLTIP : undefined}
                    onClick={() => onRemoveModel({ provider, model })}
                  />
                ) : null;

                if (auto != null) {
                  const row = toRowModel({
                    provider,
                    model,
                    selection: modelsByFullName.get(fullModelName({ provider, model })),
                    modelsLoading,
                  });
                  return (
                    <AutoModelRow key={model.id} row={row} auto={auto} modelsLoading={modelsLoading} trash={trash} />
                  );
                }

                const sublabel = contextSublabel({
                  contextLength: modelsByFullName.get(fullModelName({ provider, model }))?.properties.contextLength,
                  maxOutputTokens: modelsByFullName.get(fullModelName({ provider, model }))?.properties.maxOutputTokens,
                });
                return (
                  <div
                    key={model.id}
                    className="flex min-h-12 items-center gap-3 border-t border-border px-4 py-2 text-sm text-text-primary"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate" title={fullModelName({ provider, model })}>
                        {model.name}
                      </span>
                      {sublabel !== null ? (
                        <span className="truncate text-xs text-text-secondary">{sublabel}</span>
                      ) : null}
                    </div>
                    {trash}
                  </div>
                );
              })}

              {availableModels.length > 0 ? (
                <section>
                  <div className="border-t border-border bg-secondary-bg/40 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-text-secondary">
                    Available to add · {availableModels.length}
                  </div>
                  {availableModels.map(model => (
                    <div
                      key={model.id}
                      className="flex min-h-12 items-center gap-3 border-t border-border px-4 py-2 text-sm text-text-primary"
                    >
                      <span className="min-w-0 flex-1 truncate" title={model.name}>
                        {model.name}
                      </span>
                      <Button.Secondary
                        size="small"
                        type="button"
                        disabled={busy}
                        onClick={() => onAddModel({ provider, model })}
                      >
                        Add
                      </Button.Secondary>
                    </div>
                  ))}
                </section>
              ) : null}
            </AccordionContent>
          </AccordionItem>
        );
      })}
    </AccordionRoot>
  );
};

export default ConfiguredModelProviders;
