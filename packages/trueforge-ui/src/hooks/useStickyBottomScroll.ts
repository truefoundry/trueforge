'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const NEAR_BOTTOM_PX = 96;

function isNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX;
}

/** Keeps a scroll container pinned to the bottom as its content grows, unless the user scrolled away. */
export function useStickyBottomScroll({
  enabled,
  follow: autoFollow,
  content,
}: {
  enabled: boolean;
  follow: boolean;
  content: unknown;
}) {
  const [el, scrollRef] = useState<HTMLDivElement | null>(null);
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(false);
  const lastTopRef = useRef(0);
  const leavingBottomRef = useRef(false);

  const updatePinned = useCallback((next: boolean) => {
    pinnedRef.current = next;
    setPinned(next);
  }, []);

  const onScroll = useCallback(() => {
    if (el == null || !enabled) return;
    // When a smooth scroll leaves the bottom, its first frames are still near it, so we wait
    // until it exits that zone, reaches the top, or reverses before pinning again.
    if (leavingBottomRef.current && isNearBottom(el) && el.scrollTop > 0 && el.scrollTop <= lastTopRef.current) {
      lastTopRef.current = el.scrollTop;
      return;
    }
    leavingBottomRef.current = false;
    // When content grows between our scroll and this event, the gap widens without the user
    // moving, so we only unpin once the position actually moves up.
    if (isNearBottom(el)) updatePinned(true);
    else if (!autoFollow || el.scrollTop < lastTopRef.current) updatePinned(false);
    lastTopRef.current = el.scrollTop;
  }, [autoFollow, el, enabled, updatePinned]);

  const scrollToBottom = useCallback(() => {
    if (el == null) return;
    leavingBottomRef.current = false;
    updatePinned(true);
    el.scrollTop = el.scrollHeight;
    lastTopRef.current = el.scrollTop;
  }, [el, updatePinned]);

  const unpin = useCallback(() => {
    if (el == null || !enabled) return;
    updatePinned(false);
    leavingBottomRef.current = isNearBottom(el);
    lastTopRef.current = el.scrollTop;
  }, [el, enabled, updatePinned]);

  const sync = useCallback(() => {
    if (el == null) return;
    // When content changes while a scroll-to-top is still near the bottom, we stay unpinned so it is not undone.
    if (leavingBottomRef.current) return;
    if (autoFollow) {
      if (pinnedRef.current) scrollToBottom();
    } else {
      updatePinned(isNearBottom(el));
    }
  }, [autoFollow, el, scrollToBottom, updatePinned]);

  useLayoutEffect(() => {
    leavingBottomRef.current = false;
    if (el == null || !enabled) return;
    updatePinned(isNearBottom(el));
    lastTopRef.current = el.scrollTop;
  }, [el, enabled, updatePinned]);

  useLayoutEffect(() => {
    if (enabled) sync();
  }, [content, enabled, sync]);

  // When streamed text finishes rendering after this commit, the resize keeps the view pinned.
  useEffect(() => {
    if (el == null || !enabled || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [el, enabled, sync]);

  return { scrollRef, onScroll, showScrollToBottom: enabled && el != null && !pinned, scrollToBottom, unpin };
}
