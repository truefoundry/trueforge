'use client';

import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { useCallback, useImperativeHandle, useLayoutEffect, useState, type ReactNode, type Ref } from 'react';

import { cn } from '../lib/cn.js';

const DEFAULT_ROOT_FONT_PX = 16;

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
  /** Indexes that stay mounted even when scrolled out of the window (e.g. a streaming row). */
  pinnedIndexes?: readonly number[];
  handleRef?: Ref<VirtualListHandle>;
  className?: string;
};

/**
 * Windowed list with measured, variable-height rows. The caller owns the scroll
 * root; this only mounts the rows near the viewport.
 */
export function VirtualList<T>({
  items,
  getKey,
  renderItem,
  scrollSelector,
  estimateSizeRem,
  gapRem = 0,
  overscan = 4,
  pinnedIndexes,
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

    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measureMargin);
    for (const child of scrollElement.children) observer.observe(child);
    if (container.previousElementSibling != null) observer.observe(container.previousElementSibling);
    return () => observer.disconnect();
  }, [container, scrollElement]);

  const count = items.length;
  const rangeExtractor = useCallback(
    (range: Range) => {
      const visible = defaultRangeExtractor(range);
      if (pinnedIndexes == null || pinnedIndexes.length === 0) return visible;
      const indexes = new Set(visible);
      for (const index of pinnedIndexes) {
        if (index >= 0 && index < count) indexes.add(index);
      }
      return [...indexes].sort((a, b) => a - b);
    },
    [pinnedIndexes, count],
  );

  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollElement,
    estimateSize: () => estimateSizeRem * rootFontPx,
    gap: gapRem * rootFontPx,
    overscan,
    scrollMargin,
    rangeExtractor,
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

  return (
    <div
      ref={setContainer}
      data-slot="virtual-list"
      className={cn('relative w-full', className)}
      style={{ height: `${virtualizer.getTotalSize() / rootFontPx}rem` }}
    >
      {virtualizer.getVirtualItems().map(row => {
        const item = items[row.index];
        if (item === undefined) return null;
        return (
          <div
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${(row.start - scrollMargin) / rootFontPx}rem)` }}
          >
            {renderItem(item, row.index)}
          </div>
        );
      })}
    </div>
  );
}
