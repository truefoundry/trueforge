'use client';

import { useAuiState } from '@assistant-ui/react';
import { useTrueForgeHistoryPagination } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback, useEffect, useRef, useState } from 'react';

import { THREAD_VIEWPORT_SELECTOR } from '../atoms/ThreadShell.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { captureHistoryScrollAnchor, holdHistoryScrollAnchor } from '../utils/historyScrollAnchor.js';

/** How close to the viewport top (px) before the next older page is fetched. */
const TOP_THRESHOLD_PX = 200;

function waitForAnimationFrame(): Promise<void> {
  return new Promise(resolve => {
    requestAnimationFrame(() => {
      resolve();
    });
  });
}

/**
 * Renders `HistoryLoader` at the top of the message list and fetches
 * the next older page when the user scrolls near it. The visible message is
 * kept in place across the prepend, including while virtualized rows measure.
 *
 * Must be rendered inside `ThreadViewportShell` (it locates the scroll root
 * via the `aui_thread-viewport` data-slot on its nearest scrollable ancestor).
 */
export function HistoryLoaderContainer() {
  const HistoryLoader = useSlot('HistoryLoader');
  const { hasOlderHistory, isLoadingOlderHistory, loadOlderHistory } = useTrueForgeHistoryPagination();
  const remoteId = useAuiState(s => s.threadListItem.remoteId);

  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const inflightRef = useRef(false);
  const stopHoldRef = useRef<(() => void) | null>(null);
  const loadGenerationRef = useRef(0);

  const abandonPendingRestore = useCallback(() => {
    loadGenerationRef.current += 1;
    inflightRef.current = false;
    stopHoldRef.current?.();
    stopHoldRef.current = null;
  }, []);

  useEffect(() => {
    // This cleanup runs on unmount and when the open session changes. The thread
    // viewport stays mounted across those switches, so a delayed restore from the
    // previous load must not move the new session's scroll position.
    return () => abandonPendingRestore();
  }, [abandonPendingRestore, remoteId]);

  const maybeLoadOlder = useCallback(async () => {
    if (inflightRef.current) return;
    inflightRef.current = true;
    const generation = loadGenerationRef.current;

    const viewport = sentinel?.closest<HTMLElement>(THREAD_VIEWPORT_SELECTOR) ?? null;
    const prevScrollHeight = viewport?.scrollHeight ?? 0;
    const prevScrollTop = viewport?.scrollTop ?? 0;
    const anchor = viewport == null ? null : captureHistoryScrollAnchor(viewport);

    try {
      await loadOlderHistory();
      // loadOlderHistory resolves after the snapshot write, before React commits
      // the prepended rows. Two frames later those rows are in the DOM, first as
      // virtual estimates and then at measured height.
      await waitForAnimationFrame();
      await waitForAnimationFrame();
      if (generation !== loadGenerationRef.current) return;
      if (viewport == null || !viewport.isConnected) return;
      stopHoldRef.current?.();
      stopHoldRef.current = holdHistoryScrollAnchor({
        viewport,
        anchor,
        fallback: { prevScrollHeight, prevScrollTop },
      });
    } catch {
      // Runtime surfaces the error via onError; the sentinel stays retryable.
    } finally {
      if (generation === loadGenerationRef.current) {
        inflightRef.current = false;
      }
    }
  }, [sentinel, loadOlderHistory]);

  useEffect(() => {
    if (sentinel == null || !hasOlderHistory) return;

    const viewport = sentinel.closest<HTMLElement>(THREAD_VIEWPORT_SELECTOR);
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
  }, [sentinel, hasOlderHistory, maybeLoadOlder]);

  if (!hasOlderHistory) return null;

  return <HistoryLoader ref={setSentinel} isLoading={isLoadingOlderHistory} />;
}
