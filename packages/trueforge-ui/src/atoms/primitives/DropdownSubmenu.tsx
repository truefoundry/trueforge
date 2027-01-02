'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';

import { cn } from '../lib/cn.js';
import { themePortalRoot } from '../lib/themePortalRoot.js';

const VIEWPORT_MARGIN_PX = 8;
const PANEL_GAP_PX = 4;
/** Fallback before the panel mounts and can be measured (204×260 Figma agent list). */
const ESTIMATED_PANEL_WIDTH_PX = 204;
const ESTIMATED_PANEL_HEIGHT_PX = 260;
const FOCUSABLE_SELECTOR =
  'input:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type DropdownSubmenuProps = {
  /** Trigger row inside the parent menu (usually a menuitem). */
  trigger: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  /** Preferred side for the panel; flips when there is not enough room. */
  side?: 'right' | 'left';
  /** External trigger area whose clicks should not dismiss the submenu before click handlers run. */
  outsideInteractionRef?: RefObject<HTMLElement | null>;
};

function clamp({ value, min, max }: { value: number; min: number; max: number }): number {
  return Math.min(Math.max(value, min), max);
}

function unscaledSubmenuAnchor({ triggerEl, menuEl }: { triggerEl: HTMLElement; menuEl: HTMLElement | null }): {
  top: number;
  left: number;
  right: number;
} {
  const triggerRect = triggerEl.getBoundingClientRect();
  if (menuEl == null) {
    return { top: triggerRect.top, left: triggerRect.left, right: triggerRect.right };
  }
  const menuRect = menuEl.getBoundingClientRect();
  const width = menuEl.offsetWidth;
  const height = menuEl.offsetHeight;
  const scaleY = height > 0 && menuRect.height > 0 ? menuRect.height / height : 1;

  // Fixed menus placed with `translateX/Y(-100%)` shift their visual center while `scale` animates
  // (CSS applies `scale` before `transform`), so recover the resting box from `style.top`/`left`.
  const styleLeft = Number.parseFloat(menuEl.style.left);
  const styleTop = Number.parseFloat(menuEl.style.top);
  if (!Number.isNaN(styleLeft) && !Number.isNaN(styleTop) && width > 0 && height > 0) {
    const transform = menuEl.style.transform;
    const left = styleLeft - (transform.includes('translateX(-100%)') ? width : 0);
    const top = styleTop - (transform.includes('translateY(-100%)') ? height : 0);
    return {
      top: top + (triggerRect.top - menuRect.top) / scaleY,
      left,
      right: left + width,
    };
  }

  const halfDeltaX = width > 0 ? (width - menuRect.width) / 2 : 0;
  const menuCenterY = menuRect.top + menuRect.height / 2;
  return {
    top: scaleY === 1 ? triggerRect.top : menuCenterY + (triggerRect.top - menuCenterY) / scaleY,
    left: menuRect.left - halfDeltaX,
    right: menuRect.right + halfDeltaX,
  };
}

function resolvePanelPosition({
  anchor,
  panelWidth,
  panelHeight,
  preferredSide,
}: {
  anchor: { top: number; left: number; right: number };
  panelWidth: number;
  panelHeight: number;
  preferredSide: 'right' | 'left';
}): { top: number; left: number } {
  const spaceRight = window.innerWidth - anchor.right - VIEWPORT_MARGIN_PX;
  const spaceLeft = anchor.left - VIEWPORT_MARGIN_PX;
  const openLeft =
    preferredSide === 'left'
      ? spaceLeft >= panelWidth || spaceLeft >= spaceRight
      : spaceRight < panelWidth && spaceLeft > spaceRight;

  const left = openLeft ? anchor.left - PANEL_GAP_PX - panelWidth : anchor.right + PANEL_GAP_PX;

  // Prefer aligning to the trigger top; if that clips the bottom, shift up so the panel stays on screen.
  const maxTop = window.innerHeight - VIEWPORT_MARGIN_PX - panelHeight;
  const top = clamp({
    value: anchor.top,
    min: VIEWPORT_MARGIN_PX,
    max: Math.max(VIEWPORT_MARGIN_PX, maxTop),
  });

  return {
    top,
    left: clamp({
      value: left,
      min: VIEWPORT_MARGIN_PX,
      max: window.innerWidth - VIEWPORT_MARGIN_PX - panelWidth,
    }),
  };
}

/**
 * Nested panel beside a menu row. Opens on hover/focus/click; stays open until
 * outside click, Escape, or the parent closes it — not on pointer leave.
 * ArrowRight/Enter/Space move focus into the panel; ArrowLeft/Escape return it to the row.
 */
export function DropdownSubmenu({
  trigger,
  children,
  open: controlledOpen,
  onOpenChange,
  className,
  side = 'right',
  outsideInteractionRef,
}: DropdownSubmenuProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const focusPanelOnMountRef = useRef(false);
  const suppressFocusOpenRef = useRef(false);

  const openNow = useCallback(() => {
    setOpen(true);
  }, [setOpen]);

  const focusPanel = useCallback(() => {
    panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();
  }, []);

  // When the user leaves the panel by keyboard, focus goes back to the row; the flag stops
  // that refocus from reopening the panel through the root focus handler.
  const closeToTrigger = useCallback(() => {
    setOpen(false);
    const row = rootRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    if (row == null) return;
    suppressFocusOpenRef.current = true;
    row.focus();
    suppressFocusOpenRef.current = false;
  }, [setOpen]);

  const updatePosition = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const parentMenu = el.closest<HTMLElement>('[role="menu"]');
    const panel = panelRef.current;
    const panelWidth = panel?.offsetWidth || ESTIMATED_PANEL_WIDTH_PX;
    const panelHeight = panel?.offsetHeight || ESTIMATED_PANEL_HEIGHT_PX;
    setPos(
      resolvePanelPosition({
        anchor: unscaledSubmenuAnchor({ triggerEl: el, menuEl: parentMenu }),
        panelWidth,
        panelHeight,
        preferredSide: side,
      }),
    );
  }, [side]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }

    updatePosition();
    const parentMenu = rootRef.current?.closest<HTMLElement>('[role="menu"]');
    parentMenu?.addEventListener('animationend', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      parentMenu?.removeEventListener('animationend', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open, updatePosition]);

  const panelMounted = open && pos != null;

  // First paint uses an estimate; keep clamping when search results change the panel height.
  useLayoutEffect(() => {
    if (!panelMounted) return;
    const panel = panelRef.current;
    if (panel == null) return;
    updatePosition();
    const observer = new ResizeObserver(() => updatePosition());
    observer.observe(panel);
    return () => observer.disconnect();
  }, [panelMounted, updatePosition]);

  // When the keyboard opened a panel that was not mounted yet, focus enters it once it renders.
  useEffect(() => {
    if (!panelMounted || !focusPanelOnMountRef.current) return;
    focusPanelOnMountRef.current = false;
    focusPanel();
  }, [panelMounted, focusPanel]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      if (outsideInteractionRef?.current?.contains(target)) return;
      setOpen(false);
    };
    // Capture so a parent menu that stops bubble still closes the submenu.
    document.addEventListener('mousedown', handler, true);
    return () => document.removeEventListener('mousedown', handler, true);
  }, [open, outsideInteractionRef, setOpen]);

  const panel =
    open && pos != null
      ? createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="menu"
            style={{ top: pos.top, left: pos.left }}
            className={cn(
              'aui-popup-enter fixed z-[210] flex max-h-[min(20.5rem,calc(100vh-1rem))] min-w-[12.75rem] flex-col overflow-hidden rounded-md border border-border bg-card-bg shadow-md',
              className,
            )}
            onMouseDown={event => event.stopPropagation()}
            onKeyDown={event => {
              const inTextField =
                event.target instanceof HTMLElement && event.target.closest('input, textarea') != null;
              // Escape here closes only this panel, so stop it before the parent menu closes everything.
              if (event.key === 'Escape' || (event.key === 'ArrowLeft' && !inTextField)) {
                event.preventDefault();
                event.stopPropagation();
                closeToTrigger();
              }
            }}
          >
            {children}
          </div>,
          themePortalRoot(rootRef.current),
        )
      : null;

  return (
    <div
      ref={rootRef}
      className="relative"
      onMouseEnter={openNow}
      onFocus={() => {
        if (!suppressFocusOpenRef.current) openNow();
      }}
    >
      <div
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onKeyDown={event => {
          if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (panelMounted) {
              focusPanel();
              return;
            }
            focusPanelOnMountRef.current = true;
            openNow();
          }
          if (event.key === 'ArrowLeft' || event.key === 'Escape') {
            event.preventDefault();
            setOpen(false);
          }
        }}
      >
        {trigger}
      </div>
      {panel}
    </div>
  );
}
