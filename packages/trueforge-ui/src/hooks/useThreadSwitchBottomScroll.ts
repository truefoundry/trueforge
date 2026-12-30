'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const AT_BOTTOM_TOLERANCE_PX = 2;
const TOUCH_SCROLL_UP_THRESHOLD_PX = 4;

type SavedScrollPosition = {
  scrollTop: number;
  atBottom: boolean;
};

function isAtBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_TOLERANCE_PX;
}

/**
 * Manages scroll position across session switches on the shared thread viewport:
 * - First visit to a session (or returning to one left at the bottom) pins to the latest events.
 * - Returning to a visited session with an active running turn pins back to the bottom.
 * - Returning to a visited non-running session where the user had scrolled up restores that scroll position.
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
  const lastScrollTopRef = useRef(0);
  const activeThreadIdRef = useRef(threadId);
  const pinToBottomOnRevisitRef = useRef(pinToBottomOnRevisit);
  const savedPositionsRef = useRef(new Map<string, SavedScrollPosition>());

  const viewportRef = useCallback((el: HTMLDivElement | null) => {
    viewportElRef.current = el;
    setViewport(el);
  }, []);

  const unpin = useCallback(() => {
    pinnedRef.current = false;
    pendingRestoreTopRef.current = null;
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

  useLayoutEffect(() => {
    activeThreadIdRef.current = threadId;
    pinToBottomOnRevisitRef.current = pinToBottomOnRevisit;
  }, [threadId, pinToBottomOnRevisit]);

  // Decide scroll target on thread switch before layout/effect observers run.
  useLayoutEffect(() => {
    const saved = savedPositionsRef.current.get(threadId);
    if (saved == null || saved.atBottom || pinToBottomOnRevisitRef.current) {
      pinnedRef.current = true;
      pendingRestoreTopRef.current = null;
    } else {
      pinnedRef.current = false;
      pendingRestoreTopRef.current = saved.scrollTop;
    }
  }, [threadId]);

  useLayoutEffect(() => {
    const el = viewportElRef.current;
    if (!enabled || el == null) return;
    if (pendingRestoreTopRef.current != null) {
      const targetTop = pendingRestoreTopRef.current;
      pendingRestoreTopRef.current = null;
      el.scrollTop = targetTop;
      lastScrollTopRef.current = el.scrollTop;
      savedPositionsRef.current.set(threadId, {
        scrollTop: el.scrollTop,
        atBottom: isAtBottom(el),
      });
      return;
    }
    pinToBottom();
  }, [viewport, threadId, enabled, contentKey, pinToBottom]);

  useEffect(() => {
    if (viewport == null || !enabled) return;

    const handleScroll = () => {
      const currentTop = viewport.scrollTop;
      const atBottom = isAtBottom(viewport);
      // Content growth never decreases scrollTop and shrinking clamps at the bottom, so a
      // non-bottom decrease means the user (or approval focus) scrolled away from the bottom.
      if (!atBottom && currentTop < lastScrollTopRef.current - 1) {
        pinnedRef.current = false;
      }
      lastScrollTopRef.current = currentTop;
      savedPositionsRef.current.set(threadId, { scrollTop: currentTop, atBottom });
    };

    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        pinnedRef.current = false;
      }
    };

    let touchStartY: number | null = null;
    const handleTouchStart = (event: TouchEvent) => {
      touchStartY = event.touches[0]?.clientY ?? null;
    };
    const handleTouchMove = (event: TouchEvent) => {
      const currentY = event.touches[0]?.clientY;
      if (touchStartY != null && currentY != null && currentY > touchStartY + TOUCH_SCROLL_UP_THRESHOLD_PX) {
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
      viewport.removeEventListener('touchstart', handleTouchStart);
      viewport.removeEventListener('touchmove', handleTouchMove);
      observer?.disconnect();
    };
  }, [viewport, enabled, threadId, pinToBottom]);

  return { viewportRef, unpin };
}
