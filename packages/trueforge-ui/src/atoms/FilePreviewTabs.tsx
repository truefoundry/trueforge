'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Icon } from '../icons/Icon.js';
import { artifactType } from './artifacts/artifactDisplay.js';
import { cn } from './lib/cn.js';

export type FilePreviewTabItem = {
  key: string;
  name: string;
  /** Shown on hover, to tell apart files that share a name. */
  path: string;
};

export type FilePreviewTabsProps = {
  items: FilePreviewTabItem[];
  activeKey: string;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
};

function ScrollArrow({
  direction,
  disabled,
  onClick,
}: {
  direction: 'left' | 'right';
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      // Not `disabled`: that would blur a focused arrow on reaching the end, and Escape would stop closing the preview.
      aria-disabled={disabled}
      aria-label={`Scroll tabs ${direction}`}
      className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-text-secondary hover:bg-ghost-button-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
    >
      <Icon name={`chevron-${direction}`} size={14} />
    </button>
  );
}

export function FilePreviewTabs({ items, activeKey, onSelect, onClose }: FilePreviewTabsProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ overflowing: false, atStart: true, atEnd: true });

  const measure = useCallback(() => {
    const root = rootRef.current;
    const list = listRef.current;
    if (root == null || list == null) return;
    const next = {
      // Compared with the whole row, so showing the arrows does not change the answer and make them flicker.
      overflowing: list.scrollWidth > root.clientWidth,
      atStart: list.scrollLeft <= 0,
      atEnd: list.scrollLeft + list.clientWidth >= list.scrollWidth - 1,
    };
    setScroll(current =>
      current.overflowing === next.overflowing && current.atStart === next.atStart && current.atEnd === next.atEnd
        ? current
        : next,
    );
  }, []);

  // Runs after every render because opening, closing, or renaming a tab changes the content width.
  useLayoutEffect(measure);

  // Resizing the pane changes what fits without a render here.
  useLayoutEffect(() => {
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    if (rootRef.current != null) observer.observe(rootRef.current);
    if (listRef.current != null) observer.observe(listRef.current);
    return () => observer.disconnect();
  }, [measure]);

  // A newly opened file is appended at the end, which can be outside the scrolled strip.
  useLayoutEffect(() => {
    // Scroll the whole tab, not only its label, so the close button is not left clipped.
    const activeTab = listRef.current?.querySelector('[aria-selected="true"]')?.parentElement;
    activeTab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeKey, scroll.overflowing]);

  // A mouse wheel only scrolls vertically, so it is turned sideways; trackpad swipes already scroll natively.
  // React's onWheel is passive and cannot stop the page scrolling as well, so this listens on the element.
  useEffect(() => {
    const list = listRef.current;
    if (list == null) return;
    const turnSideways = (event: WheelEvent) => {
      // Ctrl with the wheel zooms, and a strip that fits has nothing to scroll.
      if (event.ctrlKey || list.scrollWidth <= list.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      list.scrollLeft += event.deltaY;
    };
    list.addEventListener('wheel', turnSideways, { passive: false });
    return () => list.removeEventListener('wheel', turnSideways);
  }, []);

  const scrollByHalf = (direction: 1 | -1) => {
    const list = listRef.current;
    list?.scrollBy({ left: (direction * list.clientWidth) / 2, behavior: 'smooth' });
  };

  return (
    <div ref={rootRef} className="flex min-w-0 flex-1 items-center gap-1">
      {scroll.overflowing ? (
        <ScrollArrow direction="left" disabled={scroll.atStart} onClick={() => scrollByHalf(-1)} />
      ) : null}
      <div
        ref={listRef}
        role="tablist"
        aria-label="Open files"
        data-slot="aui_file-preview-tabs"
        onScroll={measure}
        className="aui-scrollbar-hidden flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
      >
        {items.map(item => {
          const active = item.key === activeKey;
          return (
            <div
              key={item.key}
              role="presentation"
              className={cn(
                'flex h-7 max-w-44 shrink-0 items-center gap-0.5 rounded-md pr-0.5',
                active
                  ? 'bg-ghost-button-hover text-text-primary'
                  : 'text-text-secondary hover:bg-ghost-button-hover/40',
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                title={item.path}
                onClick={() => onSelect(item.key)}
                className="flex h-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md pl-2 pr-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-focus-ring"
              >
                <Icon name={artifactType({ name: item.name, isDir: false }).icon} size={14} className="shrink-0" />
                <span className="truncate">{item.name}</span>
              </button>
              <button
                type="button"
                onClick={() => onClose(item.key)}
                aria-label={`Close tab ${item.name}`}
                className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
              >
                <Icon name="xmark" size={12} />
              </button>
            </div>
          );
        })}
      </div>
      {scroll.overflowing ? (
        <ScrollArrow direction="right" disabled={scroll.atEnd} onClick={() => scrollByHalf(1)} />
      ) : null}
    </div>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    FilePreviewTabs: typeof FilePreviewTabs;
  }
}
