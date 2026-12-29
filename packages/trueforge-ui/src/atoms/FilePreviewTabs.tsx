'use client';

import { useLayoutEffect, useRef } from 'react';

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

export function FilePreviewTabs({ items, activeKey, onSelect, onClose }: FilePreviewTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);

  // A newly opened file is appended at the end, which can be outside the scrolled strip.
  useLayoutEffect(() => {
    // Scroll the whole tab, not only its label, so the close button is not left clipped.
    const activeTab = listRef.current?.querySelector('[aria-selected="true"]')?.parentElement;
    activeTab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeKey]);

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Open files"
      data-slot="aui_file-preview-tabs"
      className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
    >
      {items.map(item => {
        const active = item.key === activeKey;
        return (
          <div
            key={item.key}
            role="presentation"
            className={cn(
              'flex h-7 max-w-44 shrink-0 items-center gap-0.5 rounded-md pr-0.5',
              active ? 'bg-ghost-button-hover text-text-primary' : 'text-text-secondary hover:bg-ghost-button-hover/40',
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
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    FilePreviewTabs: typeof FilePreviewTabs;
  }
}
