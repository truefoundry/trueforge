'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const NEAR_BOTTOM_PX = 96;

function isNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX;
}

/** Keeps a scroll container pinned to the bottom as its content grows, unless the user scrolled away. */
export function useStickyBottomScroll({ enabled, content }: { enabled: boolean; content: unknown }) {
  const [el, scrollRef] = useState<HTMLDivElement | null>(null);
  const pinnedRef = useRef(false);
  const lastTopRef = useRef(0);

  const onScroll = useCallback(() => {
    if (el == null) return;
    // When content grows between our scroll and this event, the gap widens without the user
    // moving, so we only unpin once the position actually moves up.
    if (isNearBottom(el)) pinnedRef.current = true;
    else if (el.scrollTop < lastTopRef.current) pinnedRef.current = false;
    lastTopRef.current = el.scrollTop;
  }, [el]);

  const follow = useCallback(() => {
    if (el == null || !pinnedRef.current) return;
    el.scrollTop = el.scrollHeight;
    lastTopRef.current = el.scrollTop;
  }, [el]);

  useLayoutEffect(() => {
    if (el == null || !enabled) return;
    pinnedRef.current = isNearBottom(el);
    lastTopRef.current = el.scrollTop;
  }, [el, enabled]);

  useLayoutEffect(() => {
    if (enabled) follow();
  }, [content, enabled, follow]);

  // When streamed text finishes rendering after this commit, the resize keeps the view pinned.
  useEffect(() => {
    if (el == null || !enabled || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(follow);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [el, enabled, follow]);

  return { scrollRef, onScroll };
}
