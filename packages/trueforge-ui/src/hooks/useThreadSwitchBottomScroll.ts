'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const AT_BOTTOM_TOLERANCE_PX = 2;
const RESTORE_TOLERANCE_PX = 1;
const TOUCH_SCROLL_UP_THRESHOLD_PX = 4;

type SavedScrollPosition = {
  scrollTop: number;
  atBottom: boolean;
};

function isAtBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_TOLERANCE_PX;
}

function isHeightDrivenScrollShift({
  scrollDelta,
  heightDelta,
  atBottom,
}: {
  scrollDelta: number;
  heightDelta: number;
  atBottom: boolean;
}): boolean {
  if (Math.abs(heightDelta) <= RESTORE_TOLERANCE_PX) return false;
  if (heightDelta > 0) {
    // Growth (history prepend / scroll anchoring) can only shift scrollTop downward by up to heightDelta.
    return scrollDelta >= -RESTORE_TOLERANCE_PX && scrollDelta <= heightDelta + AT_BOTTOM_TOLERANCE_PX;
  }
  // Shrinking can only clamp scrollTop to the bottom or shift it upward by up to |heightDelta|.
  return atBottom || (scrollDelta <= RESTORE_TOLERANCE_PX && scrollDelta >= heightDelta - AT_BOTTOM_TOLERANCE_PX);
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
  const lastScrollHeightRef = useRef(0);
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
    lastScrollHeightRef.current = el.scrollHeight;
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
    lastScrollHeightRef.current = el.scrollHeight;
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

    const handleScroll = () => {
      // Ignore queued scroll events from a prior thread after activeThreadIdRef switched in layout phase.
      if (activeThreadIdRef.current !== threadId || !enabledRef.current) return;
      const currentTop = viewport.scrollTop;
      const currentHeight = viewport.scrollHeight;
      const atBottom = isAtBottom(viewport);
      const scrollDelta = currentTop - lastScrollTopRef.current;
      const heightDelta = currentHeight - lastScrollHeightRef.current;
      const scrollMoved = Math.abs(scrollDelta) > RESTORE_TOLERANCE_PX;

      if (isHeightDrivenScrollShift({ scrollDelta, heightDelta, atBottom })) {
        // Shifts matching scrollHeight changes come from history prepends, browser scroll anchoring,
        // or layout clamping rather than user scrolling — keep pending restores and delayed pins intact.
        lastScrollTopRef.current = currentTop;
        lastScrollHeightRef.current = currentHeight;
        if (pendingRestoreTopRef.current == null) {
          savedPositionsRef.current.set(threadId, { scrollTop: currentTop, atBottom });
        }
        return;
      }

      if (pendingRestoreTopRef.current != null) {
        // Ignore the browser's own scroll event from our programmatic restore; only clear on user movement.
        if (!scrollMoved) return;
        pendingRestoreTopRef.current = null;
        userInteractedInVisitRef.current = true;
      }
      // Content growth never decreases scrollTop and shrinking clamps at the bottom, so a
      // non-bottom decrease means the user (or approval focus) scrolled away from the bottom.
      if (!atBottom && currentTop < lastScrollTopRef.current - 1) {
        pinnedRef.current = false;
      }
      if (scrollMoved) {
        userInteractedInVisitRef.current = true;
      }
      lastScrollTopRef.current = currentTop;
      lastScrollHeightRef.current = currentHeight;
      savedPositionsRef.current.set(threadId, { scrollTop: currentTop, atBottom });
    };

    const handleWheel = (event: WheelEvent) => {
      if (activeThreadIdRef.current !== threadId || !enabledRef.current) return;
      if (event.deltaY < 0) {
        pinnedRef.current = false;
      }
      if (event.deltaY !== 0) {
        pendingRestoreTopRef.current = null;
        userInteractedInVisitRef.current = true;
      }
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
        pendingRestoreTopRef.current = null;
        userInteractedInVisitRef.current = true;
      }
      if (currentY > touchStartY + TOUCH_SCROLL_UP_THRESHOLD_PX) {
        pinnedRef.current = false;
      }
    };

    viewport.addEventListener('scroll', handleScroll, { passive: true });
    viewport.addEventListener('wheel', handleWheel, { passive: true });
    viewport.addEventListener('touchstart', handleTouchStart, { passive: true });
    viewport.addEventListener('touchmove', handleTouchMove, { passive: true });

    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (activeThreadIdRef.current !== threadId || !enabledRef.current) return;
            if (applyPendingRestore()) return;
            pinToBottom();
            // Keep scrollHeight baseline fresh even when unpinned so later keyboard/scrollbar scrolls are not masked.
            lastScrollHeightRef.current = viewport.scrollHeight;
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
      viewport.removeEventListener('touchstart', handleTouchStart);
      viewport.removeEventListener('touchmove', handleTouchMove);
      observer?.disconnect();
    };
  }, [viewport, enabled, threadId, applyPendingRestore, pinToBottom]);

  return { viewportRef, unpin };
}
