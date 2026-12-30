'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const AT_BOTTOM_TOLERANCE_PX = 2;
const TOUCH_SCROLL_UP_THRESHOLD_PX = 4;

function isAtBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_TOLERANCE_PX;
}

/**
 * Pins the shared thread viewport to the latest message after a session switch
 * (including cached revisits and async content growth) until an upward scroll
 * moves away from the bottom.
 */
export function useThreadSwitchBottomScroll({
  threadId,
  enabled,
  scrollOnTabReturn = false,
  contentKey,
}: {
  threadId: string;
  enabled: boolean;
  scrollOnTabReturn?: boolean;
  contentKey: string;
}) {
  const viewportElRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);

  const viewportRef = useCallback((el: HTMLDivElement | null) => {
    viewportElRef.current = el;
    setViewport(el);
  }, []);

  const unpin = useCallback(() => {
    pinnedRef.current = false;
  }, []);

  const pinToBottom = useCallback(() => {
    const el = viewportElRef.current;
    if (el == null || !pinnedRef.current) return;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, []);

  // Re-arm bottom pinning on every thread switch before layout/effect observers run.
  useLayoutEffect(() => {
    pinnedRef.current = true;
  }, [threadId]);

  useLayoutEffect(() => {
    if (!enabled || viewportElRef.current == null) return;
    pinToBottom();
  }, [viewport, threadId, enabled, contentKey, pinToBottom]);

  useEffect(() => {
    if (viewport == null || !enabled) return;

    const handleScroll = () => {
      const currentTop = viewport.scrollTop;
      // Content growth never decreases scrollTop and shrinking clamps at the bottom, so a
      // non-bottom decrease means the user (or approval focus) scrolled away from the bottom.
      if (!isAtBottom(viewport) && currentTop < lastScrollTopRef.current - 1) {
        pinnedRef.current = false;
      }
      lastScrollTopRef.current = currentTop;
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
  }, [viewport, enabled, pinToBottom]);

  // When returning to this browser tab during an active run without pending approvals, jump back to the latest output.
  useEffect(() => {
    if (viewport == null || !enabled || !scrollOnTabReturn) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      pinnedRef.current = true;
      pinToBottom();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [viewport, enabled, scrollOnTabReturn, pinToBottom]);

  return { viewportRef, unpin };
}
