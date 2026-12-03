'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { Icon } from '../icons/Icon.js';
import { triggerBrowserDownload } from '../utils/triggerBrowserDownload.js';
import { auiButtonClass } from './lib/buttonClasses.js';
import { cn } from './lib/cn.js';
import { readTableRows, toCsv, toMarkdownTable, toTsv } from './lib/tableExport.js';
import { DropdownMenu, DropdownMenuItem } from './primitives/DropdownMenu.js';

export type MarkdownTableProps = {
  /** The rendered `<table>` element. */
  children: ReactNode;
  /** Original markdown of this table; when it returns null the table is rebuilt from rendered cells. */
  getMarkdownSource?: () => string | null;
  /** False while the table may still be growing mid-stream, so copied output is never partial. */
  showActions?: boolean;
  className?: string;
};

const COPIED_RESET_MS = 2000;
const CSV_BOM = '\uFEFF';
const ACTION_BUTTON_CLASS = auiButtonClass({ variant: 'ghost', size: 'icon', className: 'h-7 w-7' });

export function MarkdownTable({ children, getMarkdownSource, showActions = true, className }: MarkdownTableProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_RESET_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = useCallback(
    (format: 'markdown' | 'csv' | 'tsv') => {
      const table = containerRef.current?.querySelector('table');
      if (table == null) return;
      // Rows are read at click time so the output matches what is on screen right now.
      const rows = readTableRows(table);
      const text =
        format === 'csv'
          ? toCsv(rows)
          : format === 'tsv'
            ? toTsv(rows)
            : (getMarkdownSource?.() ?? toMarkdownTable(rows));
      navigator.clipboard.writeText(text).then(
        () => setCopied(true),
        // Clipboard access can be denied by the host page; the table stays usable.
        () => undefined,
      );
    },
    [getMarkdownSource],
  );

  const download = useCallback(() => {
    const table = containerRef.current?.querySelector('table');
    if (table == null) return;
    // The BOM makes Excel read non-ASCII cell text as UTF-8.
    const csv = `${CSV_BOM}${toCsv(readTableRows(table))}`;
    triggerBrowserDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'table.csv');
  }, []);

  return (
    <div ref={containerRef} className={cn('aui-markdown-table group/table my-2 max-w-full min-w-0', className)}>
      {showActions ? (
        <div
          className={cn(
            'flex justify-end gap-1 pb-1 opacity-0 transition-opacity',
            'group-hover/table:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100',
          )}
        >
          <DropdownMenu
            trigger={
              <button
                type="button"
                title={copied ? 'Copied!' : 'Copy table'}
                aria-label="Copy table"
                className={ACTION_BUTTON_CLASS}
              >
                <Icon name={copied ? 'check' : 'copy'} size="0.875em" />
              </button>
            }
          >
            <DropdownMenuItem onClick={() => copy('markdown')}>Copy as Markdown</DropdownMenuItem>
            <DropdownMenuItem onClick={() => copy('csv')}>Copy as CSV</DropdownMenuItem>
            <DropdownMenuItem onClick={() => copy('tsv')}>Copy as TSV</DropdownMenuItem>
          </DropdownMenu>
          <button
            type="button"
            title="Download CSV"
            aria-label="Download table as CSV"
            className={ACTION_BUTTON_CLASS}
            onClick={download}
          >
            <Icon name="download" size="0.875em" />
          </button>
        </div>
      ) : null}
      {children}
    </div>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    MarkdownTable: typeof MarkdownTable;
  }
}
