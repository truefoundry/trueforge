'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

const HOVER_CLOSE_DELAY_MS = 150;
const OPEN_POPUP_SELECTOR = 'dialog[open], [aria-modal="true"], [aria-haspopup][aria-expanded="true"]';

type PressState = { kind: 'none' } | { kind: 'pointer'; pointerId: number | undefined } | { kind: 'mouse' };
type PressEvent = PointerEvent<HTMLElement> | MouseEvent<HTMLElement> | globalThis.PointerEvent | globalThis.MouseEvent;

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
  const pressRef = useRef<PressState>({ kind: 'none' });
  const releaseTimerRef = useRef<number | undefined>(undefined);
  const expandRef = useRef<(() => void) | null>(null);

  const clearPendingPress = useCallback(() => {
    window.clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = undefined;
    pressRef.current = { kind: 'none' };
  }, []);

  const schedulePressRelease = useCallback(() => {
    window.clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = window.setTimeout(() => {
      releaseTimerRef.current = undefined;
      pressRef.current = { kind: 'none' };
      expandRef.current?.();
    }, 0);
  }, []);

  // When clicking another rail control dismisses the flyout on mousedown, defer expansion until after click so compact controls stay mounted.
  const handlePressStart = useCallback((event: PressEvent) => {
    if (!openDeferredRef.current) return;
    if ('pointerType' in event) {
      if (!isHoverPointer(event)) return;
      pointerRef.current = { x: event.clientX, y: event.clientY };
      window.clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = undefined;
      pressRef.current = { kind: 'pointer', pointerId: event.pointerId };
      return;
    }
    if (pressRef.current.kind === 'pointer') return;
    window.clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = undefined;
    pressRef.current = { kind: 'mouse' };
  }, []);

  // When a touch release happens on a hybrid device during a mouse press, match the active pointer so mouse clicks are not cut short.
  const handlePressEnd = useCallback(
    (event: PressEvent) => {
      const press = pressRef.current;
      if (press.kind === 'none') return;
      if ('pointerType' in event) {
        if (press.kind !== 'pointer' || !isHoverPointer(event) || event.pointerId !== press.pointerId) return;
        if (event.type !== 'pointercancel' && event.buttons !== 0) return;
        schedulePressRelease();
        return;
      }
      if (press.kind === 'mouse') {
        if (event.buttons !== 0) return;
        schedulePressRelease();
      } else if (releaseTimerRef.current !== undefined && event.buttons === 0) {
        schedulePressRelease();
      }
    },
    [schedulePressRelease],
  );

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
    clearPendingPress();
    setPointerInside(false);
    setOpenDeferred(false);
  };

  useEffect(() => () => clearPendingPress(), [clearPendingPress]);

  useEffect(() => {
    if (collapsed) return;
    openDeferredRef.current = false;
    clearPendingPress();
    setHoverOpen(false);
    setOpenDeferred(false);
  }, [collapsed, clearPendingPress]);

  useEffect(() => {
    const rail = railRef.current;
    if (!openDeferred || rail == null) return;

    const expandIfReady = () => {
      if (pressRef.current.kind !== 'none' || hasOpenPopup(rail)) return;
      openDeferredRef.current = false;
      setOpenDeferred(false);
      // When the flyout closes under the pointer outside the rail, no leave event fires, so we check the position.
      const inside = pointerRef.current != null && isPointerOverRail({ rail, pointer: pointerRef.current });
      setPointerInside(inside);
      if (inside) setHoverOpen(true);
    };
    expandRef.current = expandIfReady;

    const trackPointerMove = (event: globalThis.PointerEvent) => {
      if (!isHoverPointer(event)) return;
      pointerRef.current = { x: event.clientX, y: event.clientY };
      if (pressRef.current.kind !== 'none' && releaseTimerRef.current === undefined && event.buttons === 0) {
        clearPendingPress();
        expandIfReady();
      }
    };

    const handleWindowBlur = () => {
      if (pressRef.current.kind !== 'none') schedulePressRelease();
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
    window.addEventListener('blur', handleWindowBlur);
    expandIfReady();

    return () => {
      if (expandRef.current === expandIfReady) expandRef.current = null;
      observer.disconnect();
      document.removeEventListener('pointermove', trackPointerMove, true);
      document.removeEventListener('pointerdown', handlePressStart, true);
      document.removeEventListener('mousedown', handlePressStart, true);
      window.removeEventListener('pointerup', handlePressEnd, true);
      window.removeEventListener('mouseup', handlePressEnd, true);
      window.removeEventListener('pointercancel', handlePressEnd, true);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [openDeferred, clearPendingPress, handlePressStart, handlePressEnd, schedulePressRelease]);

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
      onPointerDownCapture: handlePressStart,
      onMouseDownCapture: handlePressStart,
      onPointerUpCapture: handlePressEnd,
      onPointerCancelCapture: handlePressEnd,
      onMouseUpCapture: handlePressEnd,
    },
  };
}
