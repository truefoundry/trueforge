'use client';

import { useEffect, useState } from 'react';

import { parseDelimitedText, type ParsedTable } from '../../filePreview/parseDelimitedText.js';
import type { TableDelimiter } from '../../filePreview/readFilePreview.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { Button } from '../primitives/Button.js';
import { Spinner } from '../primitives/Spinner.js';

export type DelimitedTablePreviewProps = {
  text: string;
  delimiter: TableDelimiter;
};

type ViewMode = 'table' | 'raw';

type ParseState = { text: string; delimiter: TableDelimiter; table: ParsedTable | null };

const MODES: { mode: ViewMode; label: string }[] = [
  { mode: 'table', label: 'Table' },
  { mode: 'raw', label: 'Raw' },
];

/** CSV or TSV as a table with a Raw toggle. Text that cannot be parsed as a table shows as raw text only. */
export function DelimitedTablePreview({ text, delimiter }: DelimitedTablePreviewProps) {
  const TablePreview = useSlot('TablePreview');
  const [mode, setMode] = useState<ViewMode>('table');
  const [parsed, setParsed] = useState<ParseState | null>(null);

  useEffect(() => {
    let cancelled = false;
    const settle = (table: ParsedTable | null) => {
      if (!cancelled) setParsed({ text, delimiter, table });
    };
    parseDelimitedText({ text, delimiter }).then(settle, () => {
      settle(null);
    });
    return () => {
      cancelled = true;
    };
  }, [text, delimiter]);

  const rawText = (
    <pre className="m-0 min-h-full whitespace-pre-wrap break-words p-4 font-mono text-sm text-text-primary">{text}</pre>
  );
  const current = parsed?.text === text && parsed.delimiter === delimiter ? parsed : null;
  if (current == null) {
    return (
      <div className="flex h-full items-center justify-center text-text-secondary">
        <Spinner size={20} />
      </div>
    );
  }
  const { table } = current;
  if (table == null) {
    return <div className="h-full overflow-auto">{rawText}</div>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        role="group"
        aria-label="Table view"
        className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-1.5"
      >
        {MODES.map(option => {
          const selected = mode === option.mode;
          const ModeButton = selected ? Button.Secondary : Button.Ghost;
          return (
            <ModeButton
              key={option.mode}
              type="button"
              size="small"
              aria-pressed={selected}
              onClick={() => setMode(option.mode)}
            >
              {option.label}
            </ModeButton>
          );
        })}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {mode === 'table' ? (
          <TablePreview
            headers={table.headers}
            rows={table.rows}
            rowsTruncated={table.rowsTruncated}
            columnsTruncated={table.columnsTruncated}
          />
        ) : (
          rawText
        )}
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    DelimitedTablePreview: typeof DelimitedTablePreview;
  }
}
