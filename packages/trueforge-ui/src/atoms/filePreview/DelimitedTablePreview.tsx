'use client';

import { useMemo, useState } from 'react';

import { parseDelimitedText } from '../../filePreview/parseDelimitedText.js';
import { PreviewHeaderControls } from '../../filePreview/PreviewHeaderControls.js';
import type { TableDelimiter } from '../../filePreview/readFilePreview.js';
import { usePreviewParse } from '../../filePreview/usePreviewParse.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { SegmentedControl, type SegmentedControlOption } from '../primitives/SegmentedControl.js';
import { Spinner } from '../primitives/Spinner.js';

export type DelimitedTablePreviewProps = {
  text: string;
  delimiter: TableDelimiter;
};

type ViewMode = 'table' | 'raw';

const MODES = [
  { value: 'table', label: 'Table', icon: 'table' },
  { value: 'raw', label: 'Raw', icon: 'code' },
] as const satisfies readonly SegmentedControlOption<ViewMode>[];

/** CSV or TSV as a table with a Raw toggle. Text that cannot be parsed as a table shows as raw text only. */
export function DelimitedTablePreview({ text, delimiter }: DelimitedTablePreviewProps) {
  const TablePreview = useSlot('TablePreview');
  const SourceCodeView = useSlot('SourceCodeView');
  const [mode, setMode] = useState<ViewMode>('table');
  const input = useMemo(() => ({ text, delimiter }), [text, delimiter]);
  const parsed = usePreviewParse({ input, parse: parseDelimitedText });

  if (parsed.status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center text-text-secondary">
        <Spinner size={20} />
      </div>
    );
  }
  const table = parsed.status === 'ready' ? parsed.value : null;
  if (table == null) {
    return <SourceCodeView code={text} />;
  }

  return (
    <>
      <PreviewHeaderControls>
        <SegmentedControl options={MODES} value={mode} onChange={setMode} aria-label="Table view" iconOnly />
      </PreviewHeaderControls>
      {mode === 'table' ? (
        <div className="h-full overflow-auto">
          <TablePreview
            headers={table.headers}
            rows={table.rows}
            rowsTruncated={table.rowsTruncated}
            columnsTruncated={table.columnsTruncated}
          />
        </div>
      ) : (
        <SourceCodeView code={text} />
      )}
    </>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    DelimitedTablePreview: typeof DelimitedTablePreview;
  }
}
