'use client';

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { cn } from '../lib/cn.js';
import { themePortalRoot } from '../lib/themePortalRoot.js';

export type DropdownMenuProps = {
  trigger: React.ReactNode;
  children: React.ReactNode;
  align?: 'start' | 'end';
  side?: 'top' | 'bottom';
  className?: string;
  containerClassName?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  closeOnClick?: boolean;
  lockScroll?: boolean;
  /** Capture-phase outside click. Needed when a parent menu stops mousedown bubbling. */
  captureOutsideClick?: boolean;
  /** Close when keyboard focus moves outside the menu and any portaled nested menus it opened. */
  closeOnFocusOutside?: boolean;
  /** External trigger area whose pointer/focus interactions should not dismiss the menu. */
  outsideInteractionRef?: React.RefObject<HTMLElement | null>;
  /** Restores menu focus if a controlled subview changes while focus dropped outside the menu. */
  focusKey?: string | null;
};

const VIEWPORT_PAD_PX = 8;
const TRIGGER_GAP_PX = 4;

type MenuPlacement = { top: number; left: number; side: 'top' | 'bottom' };

/**
 * When the trigger sits near the bottom of the viewport (the last row of a table), a menu that always opens
 * below the trigger runs off screen and hides its last items. We open on the side with more room when the
 * preferred side is too short. We do not cap the height: nested panels such as share results paint outside the menu box.
 */
function resolvePlacement({
  trigger,
  menuHeight,
  side,
  align,
  viewportHeight,
}: {
  trigger: DOMRect;
  menuHeight: number;
  side: 'top' | 'bottom';
  align: 'start' | 'end';
  viewportHeight: number;
}): MenuPlacement {
  const spaceBelow = viewportHeight - trigger.bottom - TRIGGER_GAP_PX - VIEWPORT_PAD_PX;
  const spaceAbove = trigger.top - TRIGGER_GAP_PX - VIEWPORT_PAD_PX;
  const preferredSpace = side === 'bottom' ? spaceBelow : spaceAbove;
  const otherSpace = side === 'bottom' ? spaceAbove : spaceBelow;
  const flip = menuHeight > preferredSpace && otherSpace > preferredSpace;
  const resolvedSide = flip ? (side === 'bottom' ? 'top' : 'bottom') : side;
  return {
    top: resolvedSide === 'top' ? trigger.top - TRIGGER_GAP_PX : trigger.bottom + TRIGGER_GAP_PX,
    left: align === 'end' ? trigger.right : trigger.left,
    side: resolvedSide,
  };
}

/**
 * Some menus set their own `max-h-*` and scroll, so `scrollHeight` overstates them. `getBoundingClientRect` would
 * include the entrance scale animation, so we read the layout height with `offsetHeight`, which ignores transforms.
 */
function measureMenuHeight(menu: HTMLElement | null): number {
  return menu?.offsetHeight ?? 0;
}

// Returns true if the click was on the menu surface, not its contents or scrollbar.
export function isSurfaceClick(event: React.MouseEvent<HTMLElement>): boolean {
  return event.target === event.currentTarget;
}

/**
 * When a nested menu is portaled outside this menu's DOM, we walk from it back to the row whose
 * `aria-controls` names it, so focus inside a submenu still counts as inside the parent menu.
 */
function isWithinMenuTree({ target, roots }: { target: Node; roots: (HTMLElement | null)[] }): boolean {
  const seen = new Set<Element>();
  let node: Node | null = target;
  while (node != null) {
    const current: Node = node;
    if (roots.some(root => root?.contains(current))) return true;
    const start = current instanceof Element ? current : current.parentElement;
    const menu = start?.closest('[role="menu"][id]');
    if (menu == null || seen.has(menu)) return false;
    seen.add(menu);
    node =
      Array.from(document.querySelectorAll('[aria-controls]')).find(
        el => el.getAttribute('aria-controls') === menu.id,
      ) ?? null;
  }
  return false;
}

export function DropdownMenu({
  trigger,
  children,
  align = 'end',
  side = 'bottom',
  className,
  containerClassName,
  open: controlledOpen,
  onOpenChange,
  closeOnClick = true,
  lockScroll = false,
  captureOutsideClick = false,
  closeOnFocusOutside = false,
  outsideInteractionRef,
  focusKey,
}: DropdownMenuProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = useCallback(
    (nextOpen: boolean) => {
      if (controlledOpen === undefined) setInternalOpen(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [controlledOpen, onOpenChange],
  );
  const [pos, setPos] = useState<MenuPlacement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusedKeyRef = useRef<string | null | undefined>(undefined);
  const menuId = useId();

  const menuMounted = open && pos != null;

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }

    const update = () => {
      const el = containerRef.current;
      if (!el) return;
      // The menu is not mounted on the first pass, so its height is 0 and we place it on the preferred side.
      // Once it mounts, `menuMounted` re-runs this effect and we re-place it with the measured height.
      const menuHeight = measureMenuHeight(menuRef.current);
      const next = resolvePlacement({
        trigger: el.getBoundingClientRect(),
        menuHeight,
        side,
        align,
        viewportHeight: window.innerHeight,
      });
      setPos(prev =>
        prev != null && prev.top === next.top && prev.left === next.left && prev.side === next.side ? prev : next,
      );
    };

    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    // Menus can grow after they open, for example when a list finishes loading. We re-place them so the new
    // rows do not run past the viewport. jsdom has no ResizeObserver, so we skip it there.
    const menuEl = menuRef.current;
    const observer = menuEl != null && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (menuEl != null) observer?.observe(menuEl);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [open, align, side, menuMounted]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (containerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      if (outsideInteractionRef?.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handler, captureOutsideClick);
    return () => document.removeEventListener('mousedown', handler, captureOutsideClick);
  }, [captureOutsideClick, open, outsideInteractionRef, setOpen]);

  useEffect(() => {
    if (!open || !closeOnFocusOutside) return;
    const handler = (e: FocusEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      // Removing a focused element inside a submenu falls back to body; outside clicks use mousedown.
      if (target === document.body || target === document.documentElement) return;
      if (
        isWithinMenuTree({
          target,
          roots: [containerRef.current, menuRef.current, outsideInteractionRef?.current ?? null],
        })
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('focusin', handler);
    return () => document.removeEventListener('focusin', handler);
  }, [closeOnFocusOutside, open, outsideInteractionRef, setOpen]);

  useEffect(() => {
    if (!open || !lockScroll) return;
    const block = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      event.preventDefault();
    };
    document.addEventListener('wheel', block, { passive: false, capture: true });
    document.addEventListener('touchmove', block, { passive: false, capture: true });
    return () => {
      document.removeEventListener('wheel', block, { capture: true });
      document.removeEventListener('touchmove', block, { capture: true });
    };
  }, [open, lockScroll]);

  // Menu mounts only after `pos` is set; focus once per open, or when a controlled subview switches
  // after focus dropped outside the menu (e.g. switching composer chips without focusing the button).
  useEffect(() => {
    if (!open) {
      focusedKeyRef.current = undefined;
      return;
    }
    const targetKey = focusKey ?? '__open__';
    if (pos == null || focusedKeyRef.current === targetKey) return;
    const active = document.activeElement;
    const activeInMenu = active instanceof Node && isWithinMenuTree({ target: active, roots: [menuRef.current] });
    if (focusedKeyRef.current !== undefined && activeInMenu) {
      focusedKeyRef.current = targetKey;
      return;
    }
    const first =
      menuRef.current?.querySelector<HTMLElement>(
        '[role="menuitem"]:is([aria-selected="true"], [aria-current="true"]):not([disabled])',
      ) ?? menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])');
    // Move focus into the portaled menu even when it has no menuitem (e.g. share panel) so Escape
    // closes this menu instead of bubbling to an ancestor panel like FilePreviewPanel.
    (first ?? menuRef.current)?.focus();
    focusedKeyRef.current = targetKey;
  }, [open, pos, focusKey]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        const triggerBtn = containerRef.current?.querySelector<HTMLElement>("[aria-haspopup='menu']");
        triggerBtn?.focus();
        return;
      }

      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
        return;
      }

      // Submenus may portal a search field / listbox outside this menu — leave those keys alone.
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.closest('input, textarea, select, [contenteditable="true"], [role="listbox"], [role="combobox"]') != null
      ) {
        return;
      }

      // Focus inside a portaled nested menu belongs to that panel, not to this menu's rows.
      const activeMenu = active instanceof HTMLElement ? active.closest('[role="menu"]') : null;
      if (activeMenu != null && activeMenu !== menuRef.current) return;

      const items = Array.from(
        menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [],
      );
      if (items.length === 0) return;

      e.preventDefault();
      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      let nextIndex = currentIndex;
      if (e.key === 'ArrowDown') nextIndex = (currentIndex + 1) % items.length;
      else if (e.key === 'ArrowUp') nextIndex = (currentIndex - 1 + items.length) % items.length;
      else if (e.key === 'Home') nextIndex = 0;
      else if (e.key === 'End') nextIndex = items.length - 1;
      items[nextIndex]?.focus();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, setOpen]);

  const triggerEl = React.isValidElement(trigger)
    ? React.cloneElement(trigger as React.ReactElement<Record<string, unknown>>, {
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': open ? menuId : undefined,
        onKeyDown: (e: React.KeyboardEvent) => {
          const existing = (trigger as React.ReactElement<{ onKeyDown?: (ev: React.KeyboardEvent) => void }>).props
            .onKeyDown;
          existing?.(e);
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(true);
          }
        },
      })
    : trigger;

  const menu =
    open && pos != null
      ? createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            tabIndex={-1}
            style={{
              top: pos.top,
              left: pos.left,
              transform:
                [align === 'end' ? 'translateX(-100%)' : null, pos.side === 'top' ? 'translateY(-100%)' : null]
                  .filter(value => value !== null)
                  .join(' ') || undefined,
            }}
            className={cn(
              'aui-popup-enter fixed z-[200] flex min-w-[8rem] flex-col overscroll-contain rounded-md border border-border bg-card-bg p-1',
              'text-text-primary shadow-md',
              className,
            )}
            onMouseDown={event => event.stopPropagation()}
            onClick={
              closeOnClick
                ? event => {
                    if (isSurfaceClick(event)) return;
                    setOpen(false);
                  }
                : undefined
            }
          >
            {children}
          </div>,
          themePortalRoot(containerRef.current),
        )
      : null;

  return (
    <div ref={containerRef} className={cn('relative inline-flex', containerClassName)}>
      <div className="contents" onClick={() => setOpen(!open)}>
        {triggerEl}
      </div>
      {menu}
    </div>
  );
}

export type DropdownMenuItemProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

export function DropdownMenuItem({ className, ...props }: DropdownMenuItemProps) {
  return (
    <button
      role="menuitem"
      type="button"
      className={cn(
        'flex w-full cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none',
        // focus-visible only: open-menu auto-focus must not look like a stuck hover/selected row.
        'transition-colors hover:bg-ghost-button-hover',
        'focus-visible:bg-dropdown-selected-item-bg focus-visible:text-dropdown-selected-item-text',
        'aria-selected:bg-dropdown-selected-item-bg aria-selected:text-dropdown-selected-item-text',
        'disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export type DropdownMenuSeparatorProps = React.HTMLAttributes<HTMLDivElement>;

export function DropdownMenuSeparator({ className, ...props }: DropdownMenuSeparatorProps) {
  return <div role="separator" className={cn('-mx-1 my-1 h-px bg-border', className)} {...props} />;
}
