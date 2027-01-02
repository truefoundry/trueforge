'use client';

import { useEffect, useState, type ReactNode, type RefObject } from 'react';

import { Icon } from '../../icons/Icon.js';
import { auiButtonClass } from '../lib/buttonClasses.js';
import { useCompactLayout } from '../lib/CompactLayoutContext.js';
import { DropdownMenuItem } from '../primitives/DropdownMenu.js';
import { DropdownSubmenu } from '../primitives/DropdownSubmenu.js';
import { ResponsiveDropdownMenu } from '../primitives/ResponsiveDropdownMenu.js';
import { Tooltip } from '../primitives/Tooltip.js';

export type DraftComposerAction = {
  id: string;
  label: string;
  icon: string;
  /** Flat actions run on click; submenu rows run when their panel opens. */
  onSelect?: () => void;
  /** Nested panel. It mounts only while open, so its local state resets on every open. */
  submenu?: ReactNode;
};

export type DraftComposerActionsMenuProps = {
  actions: DraftComposerAction[];
  disabled?: boolean;
  /** Omit to let the menu manage its own open state. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Controlled open submenu id (desktop panel or compact drill-in). */
  activeSubmenuId?: string | null;
  onActiveSubmenuIdChange?: (id: string | null) => void;
  /** External trigger area whose clicks should not dismiss the menu before click handlers run. */
  outsideInteractionRef?: RefObject<HTMLElement | null>;
};

// Shared width for every nested panel, so Connectors, Skills, and Environment line up.
// The 16px/12px inset lives on the panel itself; this shell must not add padding or it stacks.
const SUBMENU_PANEL_CLASS = 'w-[21rem] max-w-[min(21rem,calc(100vw-2rem))]';

const PLUS_BUTTON_CLASS = auiButtonClass({ variant: 'ghost', size: 'icon', className: 'size-8 rounded-full' });

const MENU_CONTAINER_CLASS = 'w-48 gap-1 px-3 py-4';
const MENU_ROW_CLASS = 'gap-1.5 px-2 py-1.25 text-xs';

const ADD_MENU_TOOLTIP = 'Add files, connectors, skills and more';
const ADD_FILES_TOOLTIP = 'Add files';

function ActionLabel({ action }: { action: DraftComposerAction }) {
  return (
    <>
      <Icon name={action.icon} className="text-text-secondary size-3.5 shrink-0" />
      <span>{action.label}</span>
    </>
  );
}

/**
 * Plus menu for the composer. Flat actions close the menu on click; submenu rows
 * open a nested panel on desktop and drill into it inside the compact bottom sheet.
 */
export function DraftComposerActionsMenu({
  actions,
  disabled,
  open: openProp,
  onOpenChange,
  activeSubmenuId: activeSubmenuIdProp,
  onActiveSubmenuIdChange,
  outsideInteractionRef,
}: DraftComposerActionsMenuProps) {
  const compact = useCompactLayout();
  const [internalOpen, setInternalOpen] = useState(false);
  const [internalSubmenuId, setInternalSubmenuId] = useState<string | null>(null);
  const open = openProp ?? internalOpen;
  const activeSubmenuId = activeSubmenuIdProp !== undefined ? activeSubmenuIdProp : internalSubmenuId;

  const setActiveSubmenuId = (next: string | null) => {
    if (activeSubmenuIdProp === undefined) setInternalSubmenuId(next);
    onActiveSubmenuIdChange?.(next);
  };

  // A parent can close the menu without going through onOpenChange, so reset on `open` itself.
  useEffect(() => {
    if (open) return;
    if (activeSubmenuIdProp === undefined) setInternalSubmenuId(null);
  }, [open, activeSubmenuIdProp]);

  if (actions.length === 0) return null;

  // One flat action needs no menu: the button runs it and shows that action's icon.
  // A lone Add Files action therefore reads as an attachment control, not a plus menu.
  const [onlyAction] = actions;
  if (onlyAction != null && actions.length === 1 && onlyAction.submenu == null) {
    return (
      <Tooltip content={onlyAction.id === 'attach' ? ADD_FILES_TOOLTIP : onlyAction.label}>
        <button
          type="button"
          aria-label={onlyAction.label}
          disabled={disabled}
          className={PLUS_BUTTON_CLASS}
          onClick={onlyAction.onSelect}
        >
          <Icon name={onlyAction.icon} className="size-4" />
        </button>
      </Tooltip>
    );
  }

  const handleOpenChange = (next: boolean) => {
    if (openProp === undefined) setInternalOpen(next);
    if (!next) setActiveSubmenuId(null);
    onOpenChange?.(next);
  };

  const setSubmenuOpen = (action: DraftComposerAction, next: boolean) => {
    const nextId = next ? action.id : activeSubmenuId === action.id ? null : activeSubmenuId;
    setActiveSubmenuId(nextId);
    if (next && activeSubmenuId !== action.id) action.onSelect?.();
  };

  const drilled = compact ? actions.find(action => action.id === activeSubmenuId && action.submenu != null) : undefined;

  const renderRow = (action: DraftComposerAction) => {
    if (action.submenu == null) {
      return (
        <DropdownMenuItem
          key={action.id}
          className={MENU_ROW_CLASS}
          onClick={() => {
            action.onSelect?.();
            handleOpenChange(false);
          }}
        >
          <ActionLabel action={action} />
        </DropdownMenuItem>
      );
    }
    if (compact) {
      return (
        <DropdownMenuItem
          key={action.id}
          className={MENU_ROW_CLASS}
          aria-haspopup="menu"
          onClick={() => {
            setActiveSubmenuId(action.id);
            action.onSelect?.();
          }}
        >
          <ActionLabel action={action} />
          <Icon name="chevron-right" className="text-text-secondary ml-auto size-3.5 shrink-0" />
        </DropdownMenuItem>
      );
    }
    const submenuOpen = activeSubmenuId === action.id;
    return (
      <DropdownSubmenu
        key={action.id}
        open={submenuOpen}
        onOpenChange={next => setSubmenuOpen(action, next)}
        outsideInteractionRef={outsideInteractionRef}
        className={SUBMENU_PANEL_CLASS}
        trigger={
          <DropdownMenuItem
            className={`${MENU_ROW_CLASS} aria-expanded:bg-ghost-button-hover`}
            aria-expanded={submenuOpen}
            aria-current={submenuOpen ? 'true' : undefined}
          >
            <ActionLabel action={action} />
            <Icon name="chevron-right" className="text-text-secondary ml-auto size-3.5 shrink-0" />
          </DropdownMenuItem>
        }
      >
        {action.submenu}
      </DropdownSubmenu>
    );
  };

  const body =
    drilled?.submenu != null ? (
      <>
        <DropdownMenuItem className={MENU_ROW_CLASS} onClick={() => setActiveSubmenuId(null)}>
          <Icon name="chevron-left" className="text-text-secondary size-3.5 shrink-0" />
          <span>Back</span>
        </DropdownMenuItem>
        {drilled.submenu}
      </>
    ) : (
      actions.map(renderRow)
    );

  return (
    <ResponsiveDropdownMenu
      align="start"
      side="top"
      className={MENU_CONTAINER_CLASS}
      sheetLabel="Add to composer"
      open={open}
      onOpenChange={handleOpenChange}
      outsideInteractionRef={outsideInteractionRef}
      focusKey={activeSubmenuId}
      closeOnClick={false}
      closeOnFocusOutside
      trigger={
        <Tooltip content={ADD_MENU_TOOLTIP}>
          <button type="button" aria-label="Add" disabled={disabled} className={PLUS_BUTTON_CLASS}>
            <Icon name="plus" className="size-4" />
          </button>
        </Tooltip>
      }
    >
      {body}
    </ResponsiveDropdownMenu>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    DraftComposerActionsMenu: typeof DraftComposerActionsMenu;
  }
}
