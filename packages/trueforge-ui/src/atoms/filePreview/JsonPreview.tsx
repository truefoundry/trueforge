'use client';

import { useMemo, useState } from 'react';

import { PreviewHeaderControls } from '../../filePreview/PreviewHeaderControls.js';
import { formatJson, parseJsonLines } from '../../filePreview/parseJson.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { SegmentedControl, type SegmentedControlOption } from '../primitives/SegmentedControl.js';

export type JsonPreviewProps = {
  text: string;
  /** True for JSON Lines (`.jsonl`, `.ndjson`): one document per line. */
  lines: boolean;
};

type ViewMode = 'table' | 'formatted' | 'raw';

const MODE_OPTIONS: Record<ViewMode, SegmentedControlOption<ViewMode>> = {
  table: { value: 'table', label: 'Table', icon: 'table' },
  formatted: { value: 'formatted', label: 'Formatted', icon: 'braces' },
  raw: { value: 'raw', label: 'Raw', icon: 'code' },
};

function parseJsonText({ text, lines }: JsonPreviewProps) {
  if (lines) {
    const parsed = parseJsonLines(text);
    return parsed == null ? null : { formatted: parsed.formatted, table: parsed.table };
  }
  const formatted = formatJson(text);
  return formatted == null ? null : { formatted, table: null };
}

/**
 * JSON as indented text in a code editor with folding, or JSON Lines as a table when each line is a flat object.
 * Raw is always one toggle away because parsing a number like `12345678901234567890` and printing
 * it again changes its digits. Text that is not valid JSON shows as raw text only.
 */
export function JsonPreview({ text, lines }: JsonPreviewProps) {
  const SourceCodeView = useSlot('SourceCodeView');
  const TablePreview = useSlot('TablePreview');
  const parsed = useMemo(() => parseJsonText({ text, lines }), [text, lines]);
  const modes = useMemo<ViewMode[]>(
    () => (parsed?.table != null ? ['table', 'formatted', 'raw'] : ['formatted', 'raw']),
    [parsed],
  );
  const [chosen, setChosen] = useState<ViewMode>('table');
  const mode = modes.includes(chosen) ? chosen : (modes[0] ?? 'raw');

  if (parsed == null) return <SourceCodeView code={text} />;

  const options = modes.map(value => MODE_OPTIONS[value]);

  return (
    <>
      <PreviewHeaderControls>
        <SegmentedControl options={options} value={mode} onChange={setChosen} aria-label="JSON view" iconOnly />
      </PreviewHeaderControls>
      {mode === 'table' && parsed.table != null ? (
        <div className="h-full overflow-auto">
          <TablePreview
            headers={parsed.table.headers}
            rows={parsed.table.rows}
            rowsTruncated={parsed.table.rowsTruncated}
            columnsTruncated={parsed.table.columnsTruncated}
          />
        </div>
      ) : (
        <SourceCodeView code={mode === 'raw' ? text : parsed.formatted} language="json" />
      )}
    </>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    JsonPreview: typeof JsonPreview;
  }
}
