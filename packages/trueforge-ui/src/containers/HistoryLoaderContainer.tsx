'use client';

import { useAuiState } from '@assistant-ui/react';
import { useTrueForgeHistoryPagination } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useSlot } from '../theme/SlotsProvider.js';

/** How close to the viewport top (px) before the next older page is fetched. */
const TOP_THRESHOLD_PX = 200;

const VIEWPORT_SELECTOR = '[data-slot="aui_thread-viewport"]';

/**
 * Renders `HistoryLoader` at the top of the message list and fetches
 * the next older history page when the user scrolls near it. Scroll position
 * is preserved across the prepend so the list doesn't jump.
 *
 * Must be rendered inside `ThreadViewportShell` (it locates the scroll root
 * via the `aui_thread-viewport` data-slot on its nearest scrollable ancestor).
 */
export function HistoryLoaderContainer() {
  const HistoryLoader = useSlot('HistoryLoader');
  const { hasOlderHistory, isLoadingOlderHistory, loadOlderHistory } = useTrueForgeHistoryPagination();
  const threadId = useAuiState(s => s.threadListItem.id);
  const isThreadLoading = useAuiState(s => s.thread.isLoading);

  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const inflightEpochRef = useRef<number | null>(null);
  const epochRef = useRef(0);
  const restoreFrameRef = useRef<number | null>(null);

  useEffect(() => {
    const cancelPendingRestore = () => {
      epochRef.current += 1;
      inflightEpochRef.current = null;
      if (restoreFrameRef.current != null) {
        cancelAnimationFrame(restoreFrameRef.current);
        restoreFrameRef.current = null;
      }
    };
    cancelPendingRestore();
    return cancelPendingRestore;
  }, [threadId]);

  const maybeLoadOlder = useCallback(async () => {
    const requestEpoch = epochRef.current;
    if (inflightEpochRef.current === requestEpoch) return;
    inflightEpochRef.current = requestEpoch;

    const viewport = sentinel?.closest<HTMLElement>(VIEWPORT_SELECTOR) ?? null;
    const prevScrollHeight = viewport?.scrollHeight ?? 0;
    let latestScrollTop = viewport?.scrollTop ?? 0;
    // Track scroll moves while older history loads so a jump to bottom is not undone by a stale anchor.
    const handleViewportScroll = () => {
      if (viewport != null) {
        latestScrollTop = viewport.scrollTop;
      }
    };
    viewport?.addEventListener('scroll', handleViewportScroll, { passive: true });

    try {
      await loadOlderHistory();
      if (epochRef.current !== requestEpoch) return;
      // Wait for React to commit the prepended messages, then restore the
      // user's anchor so the list doesn't jump to the oldest message.
      restoreFrameRef.current = requestAnimationFrame(() => {
        restoreFrameRef.current = null;
        if (viewport == null || epochRef.current !== requestEpoch) return;
        const delta = viewport.scrollHeight - prevScrollHeight;
        if (delta > 0) {
          const targetTop = latestScrollTop + delta;
          if (typeof viewport.scrollTo === 'function') {
            viewport.scrollTo({ top: targetTop, behavior: 'instant' });
          } else {
            viewport.scrollTop = targetTop;
          }
        }
      });
    } catch {
      // Runtime surfaces the error via onError; the sentinel stays retryable.
    } finally {
      viewport?.removeEventListener('scroll', handleViewportScroll);
      if (inflightEpochRef.current === requestEpoch) {
        inflightEpochRef.current = null;
      }
    }
  }, [sentinel, loadOlderHistory]);

  useEffect(() => {
    if (sentinel == null || !hasOlderHistory || isThreadLoading) return;

    const viewport = sentinel.closest<HTMLElement>(VIEWPORT_SELECTOR);
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          void maybeLoadOlder();
        }
      },
      { root: viewport, rootMargin: `${TOP_THRESHOLD_PX}px 0px 0px 0px` },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, hasOlderHistory, isThreadLoading, threadId, maybeLoadOlder]);

  if (!hasOlderHistory) return null;

  return <HistoryLoader ref={setSentinel} isLoading={isLoadingOlderHistory} />;
}
