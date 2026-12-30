'use client';

import { useAuiState } from '@assistant-ui/react';
import { useTrueForgeHistoryPagination } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback, useEffect, useRef, useState } from 'react';

import { THREAD_VIEWPORT_SELECTOR } from '../atoms/ThreadShell.js';
import { useSlot } from '../theme/SlotsProvider.js';

/** How close to the viewport top (px) before the next older page is fetched. */
const TOP_THRESHOLD_PX = 200;
const ROW_KEY_SELECTOR = '[data-row-key]';

type VisibleRowAnchor = {
  rowKey: string;
  offsetPx: number;
};

function captureTopVisibleRow(viewport: HTMLElement): VisibleRowAnchor | null {
  const viewportRect = viewport.getBoundingClientRect();
  for (const node of viewport.querySelectorAll<HTMLElement>(ROW_KEY_SELECTOR)) {
    const rowKey = node.dataset['rowKey'];
    if (rowKey == null || rowKey === '') continue;
    const rect = node.getBoundingClientRect();
    if (rect.bottom > viewportRect.top && rect.top < viewportRect.bottom) {
      return { rowKey, offsetPx: rect.top - viewportRect.top };
    }
  }
  return null;
}

function findRowByKey(viewport: HTMLElement, rowKey: string): HTMLElement | null {
  for (const node of viewport.querySelectorAll<HTMLElement>(ROW_KEY_SELECTOR)) {
    if (node.dataset['rowKey'] === rowKey) return node;
  }
  return null;
}

/**
 * Renders `HistoryLoader` at the top of the message list and fetches
 * the next older history page when the user scrolls near it. Restores the
 * reading position across prepends and cancels pending restores on session change.
 */
export function HistoryLoaderContainer() {
  const HistoryLoader = useSlot('HistoryLoader');
  const { hasOlderHistory, isLoadingOlderHistory, loadOlderHistory } = useTrueForgeHistoryPagination();
  const remoteId = useAuiState(s => s.threadListItem.remoteId);

  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const inflightRef = useRef(false);
  const loadGenerationRef = useRef(0);

  useEffect(() => {
    // Viewport stays mounted across session switches; invalidate any in-flight restore for the old session.
    return () => {
      loadGenerationRef.current += 1;
      inflightRef.current = false;
    };
  }, [remoteId]);

  const maybeLoadOlder = useCallback(async () => {
    if (inflightRef.current) return;
    inflightRef.current = true;
    const generation = loadGenerationRef.current;

    const viewport = sentinel?.closest<HTMLElement>(THREAD_VIEWPORT_SELECTOR) ?? null;
    const prevScrollHeight = viewport?.scrollHeight ?? 0;
    const prevScrollTop = viewport?.scrollTop ?? 0;
    const anchor = viewport == null ? null : captureTopVisibleRow(viewport);

    try {
      await loadOlderHistory();
      // Wait for React to commit the prepended rows, then restore the visible row's
      // offset (falling back to scrollHeight delta when that row is outside the window).
      requestAnimationFrame(() => {
        if (generation !== loadGenerationRef.current || viewport == null || !viewport.isConnected) return;
        if (anchor != null) {
          const element = findRowByKey(viewport, anchor.rowKey);
          if (element != null) {
            const delta = element.getBoundingClientRect().top - viewport.getBoundingClientRect().top - anchor.offsetPx;
            if (delta !== 0) {
              viewport.scrollTo({ top: viewport.scrollTop + delta, behavior: 'instant' });
            }
            return;
          }
        }
        const delta = viewport.scrollHeight - prevScrollHeight;
        if (delta > 0) {
          viewport.scrollTo({ top: prevScrollTop + delta, behavior: 'instant' });
        }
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
