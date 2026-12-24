'use client';

import { useMemo, useState } from 'react';

import { parseDelimitedText } from '../../filePreview/parseDelimitedText.js';
import type { TableDelimiter } from '../../filePreview/readFilePreview.js';
import { usePreviewParse } from '../../filePreview/usePreviewParse.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { SegmentedControl } from '../primitives/SegmentedControl.js';
import { Spinner } from '../primitives/Spinner.js';

export type DelimitedTablePreviewProps = {
  text: string;
  delimiter: TableDelimiter;
};

type ViewMode = 'table' | 'raw';

const MODES = [
  { value: 'table', label: 'Table' },
  { value: 'raw', label: 'Raw' },
] as const satisfies readonly { value: ViewMode; label: string }[];

/** CSV or TSV as a table with a Raw toggle. Text that cannot be parsed as a table shows as raw text only. */
export function DelimitedTablePreview({ text, delimiter }: DelimitedTablePreviewProps) {
  const TablePreview = useSlot('TablePreview');
  const [mode, setMode] = useState<ViewMode>('table');
  const input = useMemo(() => ({ text, delimiter }), [text, delimiter]);
  const parsed = usePreviewParse({ input, parse: parseDelimitedText });

  const rawText = (
    <pre className="m-0 min-h-full whitespace-pre-wrap break-words p-4 font-mono text-sm text-text-primary">{text}</pre>
  );
  if (parsed.status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center text-text-secondary">
        <Spinner size={20} />
      </div>
    );
  }
  const table = parsed.status === 'ready' ? parsed.value : null;
  if (table == null) {
    return <div className="h-full overflow-auto">{rawText}</div>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center border-b border-border px-3 py-1.5">
        <SegmentedControl options={MODES} value={mode} onChange={setMode} aria-label="Table view" />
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
