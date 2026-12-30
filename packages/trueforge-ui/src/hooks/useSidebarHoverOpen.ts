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

function isPointerOverRail({ rail, pointer }: { rail: HTMLElement; pointer: { x: number; y: number } }): boolean {
  const rect = rail.getBoundingClientRect();
  return pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom;
}

/** Temporarily expands a collapsed sidebar while the pointer is over it. */
export function useSidebarHoverOpen(collapsed: boolean) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pointerInside, setPointerInside] = useState(false);
  const [openDeferred, setOpenDeferred] = useState(false);
  const railRef = useRef<HTMLElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  const handlePointerEnter = (event: PointerEvent<HTMLElement>) => {
    if (!isHoverPointer(event)) return;
    const rail = event.currentTarget;
    railRef.current = rail;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    setPointerInside(true);
    if (!collapsed || hoverOpen) return;
    // When the collapsed chat-history flyout is already open, we wait for it to close so that flyout stays usable.
    if (hasOpenPopup(rail)) setOpenDeferred(true);
    else setHoverOpen(true);
  };

  const handlePointerLeave = (event: PointerEvent<HTMLElement>) => {
    if (!isHoverPointer(event)) return;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    setPointerInside(false);
    setOpenDeferred(false);
  };

  useEffect(() => {
    if (collapsed) return;
    setHoverOpen(false);
    setOpenDeferred(false);
  }, [collapsed]);

  useEffect(() => {
    const rail = railRef.current;
    if (!openDeferred || rail == null) return;

    const trackPointer = (event: globalThis.PointerEvent) => {
      if (isHoverPointer(event)) pointerRef.current = { x: event.clientX, y: event.clientY };
    };
    const expandIfReady = () => {
      if (hasOpenPopup(rail)) return;
      setOpenDeferred(false);
      // When the flyout closes under the pointer outside the rail, no leave event fires, so we check the position.
      const inside = pointerRef.current != null && isPointerOverRail({ rail, pointer: pointerRef.current });
      setPointerInside(inside);
      if (inside) setHoverOpen(true);
    };

    const observer = new MutationObserver(expandIfReady);
    observer.observe(rail, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open', 'aria-expanded', 'aria-modal'],
    });
    document.addEventListener('pointermove', trackPointer, true);
    document.addEventListener('pointerdown', trackPointer, true);
    expandIfReady();

    return () => {
      observer.disconnect();
      document.removeEventListener('pointermove', trackPointer, true);
      document.removeEventListener('pointerdown', trackPointer, true);
    };
  }, [openDeferred]);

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
        const inside = isPointerOverRail({ rail, pointer: pointerRef.current });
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
