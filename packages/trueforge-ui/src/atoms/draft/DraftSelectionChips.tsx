'use client';

import { useEffect, type MouseEvent, type ReactElement } from 'react';

import { Icon } from '../../icons/Icon.js';
import { cn } from '../lib/cn.js';
import { CatalogLogo } from '../primitives/CatalogLogo.js';
import { Tooltip } from '../primitives/Tooltip.js';
import { useDraftCatalog } from './DraftCatalogProvider.js';
import type { DraftBuiltInTool } from './draftBuiltInTools.js';
import type { DraftMount } from './draftMounts.js';

// Built-in and connector chips beyond this collapse into one "+N" chip so the composer row stays on one line.
const MAX_TOOL_CHIPS = 3;

const CHIP_BASE_CLASS =
  'inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md border border-primary-button-bg/20 bg-primary-button-bg/10 text-xs font-medium text-text-primary transition-colors hover:border-primary-button-bg/35 hover:bg-primary-button-bg/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-50 disabled:hover:border-primary-button-bg/20 disabled:hover:bg-primary-button-bg/10';
const CHIP_ACTIVE_CLASS = 'border-primary-button-bg/40 bg-primary-button-bg/20';
const ICON_CHIP_CLASS = `${CHIP_BASE_CLASS} w-6 justify-center`;
const CHIP_CLASS = `${CHIP_BASE_CLASS} gap-1 px-1.5`;

export type DraftSelectionChipPanel = 'connectors' | 'skills';

export type DraftSelectionChipsProps = {
  builtIns?: readonly DraftBuiltInTool[];
  connectors: DraftMount[];
  skills: DraftMount[];
  disabled?: boolean;
  activePanel?: DraftSelectionChipPanel | null;
  panelId?: string;
  panelHasPopup?: 'menu' | 'dialog';
  onChipClick?: (change: { panel: DraftSelectionChipPanel; trigger: HTMLButtonElement }) => void;
};

type ToolChip = ({ kind: 'built-in' } & DraftBuiltInTool) | ({ kind: 'connector' } & DraftMount);

function namesTooltip(items: readonly { id: string; name: string }[]) {
  return (
    <span className="flex flex-col gap-0.5 text-left">
      {items.map(item => (
        <span key={item.id} className="break-all">
          {item.name}
        </span>
      ))}
    </span>
  );
}

/** Summary of the enabled built-in tools, connectors, and skills, shown beside the plus button. */
export function DraftSelectionChips({
  builtIns = [],
  connectors,
  skills,
  disabled = false,
  activePanel = null,
  panelId,
  panelHasPopup = 'menu',
  onChipClick,
}: DraftSelectionChipsProps) {
  const { connectorLogos, ensureLoaded } = useDraftCatalog();
  const hasSelection = connectors.length > 0 || skills.length > 0;

  // Logos come from the catalog, which only loads on request; load it once a connector is selected.
  useEffect(() => {
    if (hasSelection) ensureLoaded();
  }, [hasSelection, ensureLoaded]);

  if (!hasSelection && builtIns.length === 0) return null;

  const tools: ToolChip[] = [
    ...builtIns.map(tool => ({ ...tool, kind: 'built-in' as const })),
    ...connectors.map(connector => ({ ...connector, kind: 'connector' as const })),
  ];
  const visible = tools.slice(0, MAX_TOOL_CHIPS);
  const hidden = tools.slice(MAX_TOOL_CHIPS);
  const skillNames = skills.map(skill => skill.name);
  const interactive = onChipClick != null;
  const chipDisabled = disabled || !interactive;
  const connectorsOpen = activePanel === 'connectors';
  const skillsOpen = activePanel === 'skills';

  const handleConnectorsClick = (event: MouseEvent<HTMLButtonElement>) => {
    onChipClick?.({ panel: 'connectors', trigger: event.currentTarget });
  };

  const handleSkillsClick = (event: MouseEvent<HTMLButtonElement>) => {
    onChipClick?.({ panel: 'skills', trigger: event.currentTarget });
  };

  // Disabled buttons suppress pointer events in browsers, so wrap them in a non-disabled span
  // when inactive to keep hover tooltips working on icon-only chips.
  const wrapTooltipTarget = (button: ReactElement) =>
    chipDisabled ? <span className="inline-flex cursor-not-allowed">{button}</span> : button;

  return (
    <>
      {visible.map(tool => {
        const logo = tool.kind === 'connector' ? connectorLogos[tool.name] : undefined;
        return (
          <Tooltip key={`${tool.kind}:${tool.id}`} content={tool.name} className="max-w-xs whitespace-normal">
            {wrapTooltipTarget(
              <button
                type="button"
                disabled={chipDisabled}
                aria-label={tool.name}
                aria-haspopup={interactive ? panelHasPopup : undefined}
                aria-expanded={interactive ? connectorsOpen : undefined}
                aria-controls={connectorsOpen ? panelId : undefined}
                className={cn(ICON_CHIP_CLASS, connectorsOpen && CHIP_ACTIVE_CLASS)}
                onClick={handleConnectorsClick}
              >
                {tool.kind === 'built-in' ? (
                  <Icon name={tool.icon} className="size-4 shrink-0" />
                ) : logo ? (
                  <CatalogLogo src={logo} className="size-4 shrink-0" />
                ) : (
                  <span aria-hidden="true">{tool.name.charAt(0).toUpperCase()}</span>
                )}
              </button>,
            )}
          </Tooltip>
        );
      })}
      {hidden.length > 0 ? (
        <Tooltip content={namesTooltip(hidden)} className="max-w-xs whitespace-normal">
          {wrapTooltipTarget(
            <button
              type="button"
              disabled={chipDisabled}
              aria-label={`${hidden.length} more tools`}
              aria-haspopup={interactive ? panelHasPopup : undefined}
              aria-expanded={interactive ? connectorsOpen : undefined}
              aria-controls={connectorsOpen ? panelId : undefined}
              className={cn(ICON_CHIP_CLASS, connectorsOpen && CHIP_ACTIVE_CLASS)}
              onClick={handleConnectorsClick}
            >
              <span aria-hidden="true">+{hidden.length}</span>
            </button>,
          )}
        </Tooltip>
      ) : null}
      {skills.length > 0 ? (
        <Tooltip content={namesTooltip(skills)} className="max-w-xs whitespace-normal">
          {wrapTooltipTarget(
            <button
              type="button"
              disabled={chipDisabled}
              aria-label={skills.length === 1 ? `Skill: ${skillNames[0]}` : `Skills: ${skillNames.join(', ')}`}
              aria-haspopup={interactive ? panelHasPopup : undefined}
              aria-expanded={interactive ? skillsOpen : undefined}
              aria-controls={skillsOpen ? panelId : undefined}
              className={cn(CHIP_CLASS, skillsOpen && CHIP_ACTIVE_CLASS)}
              onClick={handleSkillsClick}
            >
              <Icon name="scroll-text" className="text-text-secondary size-3.5 shrink-0" />
              <span>{skills.length === 1 ? '1 Skill' : `${skills.length} Skills`}</span>
            </button>,
          )}
        </Tooltip>
      ) : null}
    </>
  );
}
