'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const AT_BOTTOM_TOLERANCE_PX = 2;
const RESTORE_TOLERANCE_PX = 1;
const TOUCH_SCROLL_UP_THRESHOLD_PX = 4;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

type SavedScrollPosition = {
  scrollTop: number;
  atBottom: boolean;
};

function isAtBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_TOLERANCE_PX;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  );
}

/**
 * Manages scroll position across session switches on the shared thread viewport:
 * - First visit to a session (or returning to one left at the bottom) pins to the latest events.
 * - Returning to a visited session with an active running turn pins back to the bottom,
 *   including when `isRunning` becomes true after the revisit finishes reloading.
 * - Returning to a visited non-running session where the user had scrolled up restores that
 *   offset (reapplying as async content grows if initially clamped).
 */
export function useThreadSwitchBottomScroll({
  threadId,
  enabled,
  pinToBottomOnRevisit = false,
  contentKey,
}: {
  threadId: string;
  enabled: boolean;
  pinToBottomOnRevisit?: boolean;
  contentKey: string;
}) {
  const viewportElRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  const pendingRestoreTopRef = useRef<number | null>(null);
  const userInteractedInVisitRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const activeThreadIdRef = useRef(threadId);
  const enabledRef = useRef(enabled);
  const pinToBottomOnRevisitRef = useRef(pinToBottomOnRevisit);
  const savedPositionsRef = useRef(new Map<string, SavedScrollPosition>());

  const viewportRef = useCallback((el: HTMLDivElement | null) => {
    viewportElRef.current = el;
    setViewport(el);
  }, []);

  const unpin = useCallback(() => {
    pinnedRef.current = false;
    pendingRestoreTopRef.current = null;
    userInteractedInVisitRef.current = true;
  }, []);

  const pinToBottom = useCallback(() => {
    const el = viewportElRef.current;
    if (el == null || !pinnedRef.current) return;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
    savedPositionsRef.current.set(activeThreadIdRef.current, {
      scrollTop: el.scrollTop,
      atBottom: true,
    });
  }, []);

  const applyPendingRestore = useCallback(() => {
    const el = viewportElRef.current;
    const targetTop = pendingRestoreTopRef.current;
    if (el == null || targetTop == null) return false;
    el.scrollTop = targetTop;
    lastScrollTopRef.current = el.scrollTop;
    // Keep the restore target armed if content has not grown tall enough yet so
    // ResizeObserver can finish restoring without overwriting the saved position.
    if (Math.abs(el.scrollTop - targetTop) <= RESTORE_TOLERANCE_PX) {
      pendingRestoreTopRef.current = null;
      savedPositionsRef.current.set(activeThreadIdRef.current, {
        scrollTop: el.scrollTop,
        atBottom: isAtBottom(el),
      });
    }
    return true;
  }, []);

  useLayoutEffect(() => {
    activeThreadIdRef.current = threadId;
    enabledRef.current = enabled;
    pinToBottomOnRevisitRef.current = pinToBottomOnRevisit;
  }, [threadId, enabled, pinToBottomOnRevisit]);

  // Decide scroll target on thread switch before layout/effect observers run.
  useLayoutEffect(() => {
    userInteractedInVisitRef.current = false;
    const saved = savedPositionsRef.current.get(threadId);
    if (saved == null || saved.atBottom || pinToBottomOnRevisitRef.current) {
      pinnedRef.current = true;
      pendingRestoreTopRef.current = null;
    } else {
      pinnedRef.current = false;
      pendingRestoreTopRef.current = saved.scrollTop;
    }
  }, [threadId]);

  // A revisited running session can briefly report isRunning=false while load() re-subscribes;
  // pin once the active run is discovered unless the user already interacted during this visit.
  useLayoutEffect(() => {
    if (!enabled || !pinToBottomOnRevisit || userInteractedInVisitRef.current) return;
    pinnedRef.current = true;
    pendingRestoreTopRef.current = null;
    pinToBottom();
  }, [enabled, pinToBottomOnRevisit, pinToBottom]);

  useLayoutEffect(() => {
    if (!enabled || viewportElRef.current == null) return;
    if (applyPendingRestore()) return;
    pinToBottom();
  }, [viewport, threadId, enabled, contentKey, applyPendingRestore, pinToBottom]);

  useEffect(() => {
    if (viewport == null || !enabled) return;

    const markUserInteraction = () => {
      pendingRestoreTopRef.current = null;
      userInteractedInVisitRef.current = true;
    };

    const handleScroll = () => {
      // Ignore queued scroll events from a prior thread after activeThreadIdRef switched in layout phase.
      if (activeThreadIdRef.current !== threadId || !enabledRef.current) return;
      const currentTop = viewport.scrollTop;
      const atBottom = isAtBottom(viewport);

      // Content growth/anchoring/prepends never decrease scrollTop and shrinking clamps at the bottom,
      // so a non-bottom upward scroll is always user scrolling (or approval focus). Downward layout
      // shifts are intentionally not treated as user interaction; direct input listeners handle those.
      if (!atBottom && currentTop < lastScrollTopRef.current - RESTORE_TOLERANCE_PX) {
        pinnedRef.current = false;
        markUserInteraction();
      }

      lastScrollTopRef.current = currentTop;
      if (pendingRestoreTopRef.current == null) {
        savedPositionsRef.current.set(threadId, { scrollTop: currentTop, atBottom });
      }
    };

    const handleWheel = (event: WheelEvent) => {
      if (activeThreadIdRef.current !== threadId || !enabledRef.current) return;
      if (event.deltaY < 0) {
        pinnedRef.current = false;
      }
      if (event.deltaY !== 0) {
        markUserInteraction();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (activeThreadIdRef.current !== threadId || !enabledRef.current) return;
      // Clicks on the viewport's scrollbar track/thumb land outside clientWidth/clientHeight.
      if (
        event.target === viewport &&
        (event.offsetX >= viewport.clientWidth || event.offsetY >= viewport.clientHeight)
      ) {
        markUserInteraction();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeThreadIdRef.current !== threadId || !enabledRef.current) return;
      if (!SCROLL_KEYS.has(event.key) || isEditableTarget(event.target)) return;
      if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home') {
        pinnedRef.current = false;
      }
      markUserInteraction();
    };

    let touchStartY: number | null = null;
    const handleTouchStart = (event: TouchEvent) => {
      touchStartY = event.touches[0]?.clientY ?? null;
    };
    const handleTouchMove = (event: TouchEvent) => {
      if (activeThreadIdRef.current !== threadId || !enabledRef.current) return;
      const currentY = event.touches[0]?.clientY;
      if (touchStartY == null || currentY == null) return;
      if (Math.abs(currentY - touchStartY) > TOUCH_SCROLL_UP_THRESHOLD_PX) {
        markUserInteraction();
      }
      if (currentY > touchStartY + TOUCH_SCROLL_UP_THRESHOLD_PX) {
        pinnedRef.current = false;
      }
    };

    viewport.addEventListener('scroll', handleScroll, { passive: true });
    viewport.addEventListener('wheel', handleWheel, { passive: true });
    viewport.addEventListener('pointerdown', handlePointerDown, { passive: true });
    viewport.addEventListener('keydown', handleKeyDown, { passive: true });
    viewport.addEventListener('touchstart', handleTouchStart, { passive: true });
    viewport.addEventListener('touchmove', handleTouchMove, { passive: true });

    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (activeThreadIdRef.current !== threadId || !enabledRef.current) return;
            if (applyPendingRestore()) return;
            pinToBottom();
          });
    if (observer != null) {
      const targets = new Set<Element>([viewport, ...Array.from(viewport.children)]);
      const contentEl = viewport.querySelector('[data-slot="aui_thread-content"]');
      if (contentEl != null) {
        targets.add(contentEl);
      }
      for (const target of targets) {
        observer.observe(target);
      }
    }

    return () => {
      viewport.removeEventListener('scroll', handleScroll);
      viewport.removeEventListener('wheel', handleWheel);
      viewport.removeEventListener('pointerdown', handlePointerDown);
      viewport.removeEventListener('keydown', handleKeyDown);
      viewport.removeEventListener('touchstart', handleTouchStart);
      viewport.removeEventListener('touchmove', handleTouchMove);
      observer?.disconnect();
    };
  }, [viewport, enabled, threadId, applyPendingRestore, pinToBottom]);

  return { viewportRef, unpin };
}
