'use client';

import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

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
  const openDeferredRef = useRef(false);
  const pointerPressedRef = useRef(false);

  const handlePointerEnter = (event: PointerEvent<HTMLElement>) => {
    if (!isHoverPointer(event)) return;
    const rail = event.currentTarget;
    railRef.current = rail;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    setPointerInside(true);
    if (!collapsed || hoverOpen) return;
    // When the collapsed chat-history flyout is already open, we wait for it to close so that flyout stays usable.
    if (hasOpenPopup(rail)) {
      openDeferredRef.current = true;
      setOpenDeferred(true);
    } else {
      setHoverOpen(true);
    }
  };

  const handlePointerLeave = (event: PointerEvent<HTMLElement>) => {
    if (!isHoverPointer(event)) return;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    openDeferredRef.current = false;
    pointerPressedRef.current = false;
    setPointerInside(false);
    setOpenDeferred(false);
  };

  // When a click begins on the rail before the deferred-open effect attaches, mark the press so expansion waits for click.
  const handlePressStartCapture = (event: PointerEvent<HTMLElement> | MouseEvent<HTMLElement>) => {
    if (!openDeferredRef.current) return;
    if ('pointerType' in event) {
      if (!isHoverPointer(event)) return;
      pointerRef.current = { x: event.clientX, y: event.clientY };
    }
    pointerPressedRef.current = true;
  };

  useEffect(() => {
    if (collapsed) return;
    openDeferredRef.current = false;
    pointerPressedRef.current = false;
    setHoverOpen(false);
    setOpenDeferred(false);
  }, [collapsed]);

  useEffect(() => {
    const rail = railRef.current;
    if (!openDeferred || rail == null) return;

    let releaseTimer: number | undefined;

    const expandIfReady = () => {
      if (pointerPressedRef.current || hasOpenPopup(rail)) return;
      openDeferredRef.current = false;
      setOpenDeferred(false);
      // When the flyout closes under the pointer outside the rail, no leave event fires, so we check the position.
      const inside = pointerRef.current != null && isPointerOverRail({ rail, pointer: pointerRef.current });
      setPointerInside(inside);
      if (inside) setHoverOpen(true);
    };

    const trackPointerMove = (event: globalThis.PointerEvent) => {
      if (!isHoverPointer(event)) return;
      pointerRef.current = { x: event.clientX, y: event.clientY };
      if (pointerPressedRef.current && releaseTimer === undefined && event.buttons === 0) {
        pointerPressedRef.current = false;
        expandIfReady();
      }
    };

    // When clicking another rail control dismisses the flyout on mousedown, defer expansion until after click so compact controls stay mounted.
    const handlePressStart = (event: globalThis.PointerEvent | globalThis.MouseEvent) => {
      if ('pointerType' in event) {
        if (!isHoverPointer(event)) return;
        pointerRef.current = { x: event.clientX, y: event.clientY };
      }
      pointerPressedRef.current = true;
      window.clearTimeout(releaseTimer);
      releaseTimer = undefined;
    };

    const handlePressEnd = () => {
      if (!pointerPressedRef.current) return;
      window.clearTimeout(releaseTimer);
      releaseTimer = window.setTimeout(() => {
        releaseTimer = undefined;
        pointerPressedRef.current = false;
        expandIfReady();
      }, 0);
    };

    const observer = new MutationObserver(expandIfReady);
    observer.observe(rail, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open', 'aria-expanded', 'aria-modal'],
    });
    document.addEventListener('pointermove', trackPointerMove, true);
    document.addEventListener('pointerdown', handlePressStart, true);
    document.addEventListener('mousedown', handlePressStart, true);
    window.addEventListener('pointerup', handlePressEnd, true);
    window.addEventListener('mouseup', handlePressEnd, true);
    window.addEventListener('pointercancel', handlePressEnd, true);
    window.addEventListener('blur', handlePressEnd);
    expandIfReady();

    return () => {
      window.clearTimeout(releaseTimer);
      observer.disconnect();
      document.removeEventListener('pointermove', trackPointerMove, true);
      document.removeEventListener('pointerdown', handlePressStart, true);
      document.removeEventListener('mousedown', handlePressStart, true);
      window.removeEventListener('pointerup', handlePressEnd, true);
      window.removeEventListener('mouseup', handlePressEnd, true);
      window.removeEventListener('pointercancel', handlePressEnd, true);
      window.removeEventListener('blur', handlePressEnd);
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
    hoverHandlers: {
      onPointerEnter: handlePointerEnter,
      onPointerLeave: handlePointerLeave,
      onPointerDownCapture: handlePressStartCapture,
      onMouseDownCapture: handlePressStartCapture,
    },
  };
}
