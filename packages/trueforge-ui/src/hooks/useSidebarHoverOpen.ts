'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';

const HOVER_CLOSE_DELAY_MS = 150;
const OPEN_POPUP_SELECTOR = 'dialog[open], [aria-modal="true"], [aria-haspopup][aria-expanded="true"]';

function hasOpenPopup(rail: HTMLElement): boolean {
  return rail.querySelector(OPEN_POPUP_SELECTOR) != null;
}

function isHoverPointer(event: { pointerType: string }): boolean {
  return event.pointerType !== 'touch';
}

/** Temporarily expands a collapsed sidebar while the pointer is over it. */
export function useSidebarHoverOpen(collapsed: boolean) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pointerInside, setPointerInside] = useState(false);
  const railRef = useRef<HTMLElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  const handlePointerEnter = (event: PointerEvent<HTMLElement>) => {
    if (!isHoverPointer(event)) return;
    const rail = event.currentTarget;
    railRef.current = rail;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    setPointerInside(true);
    // When the collapsed chat-history flyout is already open, we leave the rail collapsed so that flyout stays usable.
    if (collapsed && !hoverOpen && !hasOpenPopup(rail)) setHoverOpen(true);
  };

  const handlePointerLeave = (event: PointerEvent<HTMLElement>) => {
    if (!isHoverPointer(event)) return;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    setPointerInside(false);
  };

  useEffect(() => {
    if (!collapsed) setHoverOpen(false);
  }, [collapsed]);

  useEffect(() => {
    const rail = railRef.current;
    if (!hoverOpen || rail == null) return;

    let closeTimer: number | undefined;
    let popupWasOpen = hasOpenPopup(rail);

    const scheduleClose = () => {
      window.clearTimeout(closeTimer);
      closeTimer = window.setTimeout(() => {
        if (!hasOpenPopup(rail)) setHoverOpen(false);
      }, HOVER_CLOSE_DELAY_MS);
    };

    const trackPointer = (event: globalThis.PointerEvent) => {
      if (isHoverPointer(event)) pointerRef.current = { x: event.clientX, y: event.clientY };
    };

    // When a menu or dialog from the sidebar closes, the pointer may already be outside without a leave event,
    // so we recheck its position against the rail before deciding whether to close.
    const observer = new MutationObserver(() => {
      const popupOpen = hasOpenPopup(rail);
      if (popupWasOpen && !popupOpen && pointerRef.current != null) {
        const rect = rail.getBoundingClientRect();
        const { x, y } = pointerRef.current;
        const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
        setPointerInside(inside);
        if (!inside) scheduleClose();
      }
      popupWasOpen = popupOpen;
    });
    observer.observe(rail, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open', 'aria-expanded', 'aria-modal'],
    });
    document.addEventListener('pointermove', trackPointer, true);
    document.addEventListener('pointerdown', trackPointer, true);
    if (!pointerInside) scheduleClose();

    return () => {
      window.clearTimeout(closeTimer);
      observer.disconnect();
      document.removeEventListener('pointermove', trackPointer, true);
      document.removeEventListener('pointerdown', trackPointer, true);
    };
  }, [hoverOpen, pointerInside]);

  return {
    hoverOpen: collapsed && hoverOpen,
    hoverHandlers: { onPointerEnter: handlePointerEnter, onPointerLeave: handlePointerLeave },
  };
}
