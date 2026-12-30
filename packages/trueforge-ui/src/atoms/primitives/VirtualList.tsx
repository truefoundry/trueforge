'use client';

import { useVirtualizer } from '@tanstack/react-virtual';
import { useImperativeHandle, useLayoutEffect, useState, type ReactNode, type Ref } from 'react';

import { cn } from '../lib/cn.js';

const DEFAULT_ROOT_FONT_PX = 16;
const DEFAULT_INITIAL_RECT = { width: 800, height: 800 };
const AT_BOTTOM_THRESHOLD_PX = 4;

function readRootFontPx(): number {
  if (typeof document === 'undefined') return DEFAULT_ROOT_FONT_PX;
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : DEFAULT_ROOT_FONT_PX;
}

export type VirtualListHandle = {
  scrollToIndex: (index: number, options?: { align?: 'start' | 'center' | 'end'; behavior?: ScrollBehavior }) => void;
};

export type VirtualListProps<T> = {
  items: readonly T[];
  getKey: (item: T) => string;
  renderItem: (item: T, index: number) => ReactNode;
  /** Nearest ancestor matching this selector is the scroll root the window follows. */
  scrollSelector: string;
  /** First-paint height guess per row; rows are re-measured once mounted. */
  estimateSizeRem: number;
  gapRem?: number;
  /** Rows rendered beyond the visible window on each side. */
  overscan?: number;
  /** Suppress backward measurement adjustments while already pinned at the bottom of the scroll root. */
  pinBottomGuard?: boolean;
  handleRef?: Ref<VirtualListHandle>;
  className?: string;
};

/**
 * Windowed list with measured, variable-height rows rendered in normal document
 * flow via top and bottom padding spacers. The caller owns the scroll root.
 */
export function VirtualList<T>({
  items,
  getKey,
  renderItem,
  scrollSelector,
  estimateSizeRem,
  gapRem = 0,
  overscan = 4,
  pinBottomGuard = false,
  handleRef,
  className,
}: VirtualListProps<T>) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [rootFontPx] = useState(readRootFontPx);
  const [scrollMargin, setScrollMargin] = useState(0);

  const scrollElement = container?.closest<HTMLElement>(scrollSelector) ?? null;

  // The list sits below other content in the scroll root (header, loaders), so rows
  // need that offset. It changes whenever that content resizes.
  useLayoutEffect(() => {
    if (container == null || scrollElement == null) return undefined;

    const measureMargin = () => {
      const margin =
        container.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top + scrollElement.scrollTop;
      setScrollMargin(Math.round(margin));
    };
    measureMargin();

    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measureMargin);

    // Observe only siblings above the list along the path to the scroll root; observing an
    // ancestor of the list itself would re-run getBoundingClientRect() on every row resize/stream.
    const syncPrecedingSiblings = () => {
      if (resizeObserver == null) return;
      resizeObserver.disconnect();
      let current: HTMLElement | null = container;
      while (current != null && current !== scrollElement) {
        let sibling = current.previousElementSibling;
        while (sibling != null) {
          resizeObserver.observe(sibling);
          sibling = sibling.previousElementSibling;
        }
        current = current.parentElement;
      }
    };
    syncPrecedingSiblings();

    // Watch direct childList changes on ancestors so siblings above the list (e.g. HistoryLoader)
    // that mount or unmount after initial render still refresh scrollMargin and ResizeObserver targets.
    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => {
        syncPrecedingSiblings();
        measureMargin();
      });
      let parent: HTMLElement | null = container.parentElement;
      while (parent != null) {
        mutationObserver.observe(parent, { childList: true });
        if (parent === scrollElement) break;
        parent = parent.parentElement;
      }
    }

    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [container, scrollElement]);

  const count = items.length;
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollElement,
    estimateSize: () => estimateSizeRem * rootFontPx,
    gap: gapRem * rootFontPx,
    overscan,
    scrollMargin,
    initialRect: DEFAULT_INITIAL_RECT,
    observeElementRect: (instance, cb) => {
      const el = instance.scrollElement;
      if (el == null) return undefined;
      const report = () => {
        const rect = el.getBoundingClientRect();
        const height = rect.height || el.clientHeight;
        const width = rect.width || el.clientWidth;
        // Keep initialRect when layout is absent (e.g. jsdom tests without layout stubs).
        if (height > 0 || width > 0) {
          cb({ width, height });
        }
      };
      report();
      if (typeof ResizeObserver === 'undefined') return undefined;
      const observer = new ResizeObserver(report);
      observer.observe(el);
      return () => observer.disconnect();
    },
    scrollToFn: (offset, { adjustments = 0, behavior }, instance) => {
      const el = instance.scrollElement;
      if (el == null) return;
      const top = offset + adjustments;
      if (pinBottomGuard && adjustments !== 0) {
        const maxScroll = el.scrollHeight - el.clientHeight;
        if (maxScroll - el.scrollTop <= AT_BOTTOM_THRESHOLD_PX && top < maxScroll) {
          return;
        }
      }
      if (typeof el.scrollTo === 'function') {
        el.scrollTo({ top, ...(behavior !== undefined ? { behavior } : {}) });
      } else {
        el.scrollTop = top;
      }
    },
    getItemKey: index => {
      const item = items[index];
      return item === undefined ? index : getKey(item);
    },
  });

  useImperativeHandle(
    handleRef,
    () => ({
      scrollToIndex: (index, options) => virtualizer.scrollToIndex(index, options),
    }),
    [virtualizer],
  );

  const virtualItems = virtualizer.getVirtualItems();
  const firstItem = virtualItems[0];
  const lastItem = virtualItems[virtualItems.length - 1];
  const paddingTopPx = firstItem == null ? 0 : Math.max(0, firstItem.start - scrollMargin);
  const paddingBottomPx =
    lastItem == null
      ? virtualizer.getTotalSize()
      : Math.max(0, virtualizer.getTotalSize() - (lastItem.end - scrollMargin));

  return (
    <div
      ref={setContainer}
      data-slot="virtual-list"
      className={cn('flex w-full flex-col', className)}
      style={{
        paddingTop: `${paddingTopPx / rootFontPx}rem`,
        paddingBottom: `${paddingBottomPx / rootFontPx}rem`,
        ...(gapRem > 0 ? { rowGap: `${gapRem}rem` } : {}),
      }}
    >
      {virtualItems.map(row => {
        const item = items[row.index];
        if (item === undefined) return null;
        return (
          <div key={row.key} data-index={row.index} data-row-key={String(row.key)} ref={virtualizer.measureElement}>
            {renderItem(item, row.index)}
          </div>
        );
      })}
    </div>
  );
}
