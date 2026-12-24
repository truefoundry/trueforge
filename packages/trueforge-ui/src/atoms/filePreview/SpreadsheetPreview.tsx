'use client';

import { useState } from 'react';

import { parseSpreadsheet } from '../../filePreview/parseSpreadsheet.js';
import { usePreviewParse } from '../../filePreview/usePreviewParse.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { SegmentedControl } from '../primitives/SegmentedControl.js';
import { Spinner } from '../primitives/Spinner.js';

export type SpreadsheetPreviewProps = {
  blob: Blob;
};

const MESSAGE_CLASS = 'flex h-full items-center justify-center px-6 text-center text-sm text-text-secondary';

/** An .xlsx workbook with one tab per sheet. Cell values show as stored; formulas show their last saved result. */
export function SpreadsheetPreview({ blob }: SpreadsheetPreviewProps) {
  const TablePreview = useSlot('TablePreview');
  const parsed = usePreviewParse({ input: blob, parse: parseSpreadsheet });
  const [chosenSheet, setChosenSheet] = useState<string | null>(null);

  if (parsed.status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center text-text-secondary">
        <Spinner size={20} />
      </div>
    );
  }
  if (parsed.status === 'failed' || parsed.value.length === 0) {
    return <div className={MESSAGE_CLASS}>No preview available</div>;
  }

  const sheets = parsed.value;
  const sheet = sheets.find(candidate => candidate.name === chosenSheet) ?? sheets[0];
  if (sheet == null) return null;
  const sheetOptions = sheets.map(candidate => ({ value: candidate.name, label: candidate.name }));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center overflow-x-auto border-b border-border px-3 py-1.5">
        <SegmentedControl options={sheetOptions} value={sheet.name} onChange={setChosenSheet} aria-label="Sheets" />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {sheet.table == null ? (
          <div className={MESSAGE_CLASS}>This sheet is empty.</div>
        ) : (
          <TablePreview
            // Each sheet starts unsorted at default column widths.
            key={sheet.name}
            headers={sheet.table.headers}
            rows={sheet.table.rows}
            rowsTruncated={sheet.table.rowsTruncated}
            columnsTruncated={sheet.table.columnsTruncated}
          />
        )}
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    SpreadsheetPreview: typeof SpreadsheetPreview;
  }
}
