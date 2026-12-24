'use client';

import { useMemo, useState } from 'react';

import { formatJson, parseJsonLines } from '../../filePreview/parseJson.js';
import { PreviewHeaderControls } from '../../filePreview/PreviewHeaderControls.js';
import { FILE_PREVIEW_HIGHLIGHT_CHAR_LIMIT } from '../../filePreview/readFilePreview.js';
import { useSlot, useThemeMode } from '../../theme/SlotsProvider.js';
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

const RAW_TEXT_CLASS = 'm-0 min-h-full whitespace-pre-wrap break-words p-4 font-mono text-sm text-text-primary';

function parseJsonText({ text, lines }: JsonPreviewProps) {
  if (lines) {
    const parsed = parseJsonLines(text);
    return parsed == null ? null : { formatted: parsed.formatted, table: parsed.table };
  }
  const formatted = formatJson(text);
  return formatted == null ? null : { formatted, table: null };
}

/**
 * JSON as indented, highlighted text, or JSON Lines as a table when each line is a flat object.
 * Raw is always one toggle away because parsing a number like `12345678901234567890` and printing
 * it again changes its digits. Text that is not valid JSON shows as raw text only.
 */
export function JsonPreview({ text, lines }: JsonPreviewProps) {
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');
  const TablePreview = useSlot('TablePreview');
  const darkTheme = useThemeMode() === 'dark';
  const parsed = useMemo(() => parseJsonText({ text, lines }), [text, lines]);
  const modes = useMemo<ViewMode[]>(
    () => (parsed?.table != null ? ['table', 'formatted', 'raw'] : ['formatted', 'raw']),
    [parsed],
  );
  const [chosen, setChosen] = useState<ViewMode>('table');
  const mode = modes.includes(chosen) ? chosen : (modes[0] ?? 'raw');

  if (parsed == null) {
    return (
      <div className="h-full overflow-auto">
        <pre className={RAW_TEXT_CLASS}>{text}</pre>
      </div>
    );
  }

  const options = modes.map(value => MODE_OPTIONS[value]);
  const shown = mode === 'raw' ? text : parsed.formatted;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PreviewHeaderControls>
        <SegmentedControl options={options} value={mode} onChange={setChosen} aria-label="JSON view" iconOnly />
      </PreviewHeaderControls>
      <div className="min-h-0 flex-1 overflow-auto">
        {mode === 'table' && parsed.table != null ? (
          <TablePreview
            headers={parsed.table.headers}
            rows={parsed.table.rows}
            rowsTruncated={parsed.table.rowsTruncated}
            columnsTruncated={parsed.table.columnsTruncated}
          />
        ) : mode === 'formatted' && shown.length <= FILE_PREVIEW_HIGHLIGHT_CHAR_LIMIT ? (
          <SyntaxHighlighter
            code={shown}
            language="json"
            showLineNumbers
            darkTheme={darkTheme}
            // Stretch the highlighted `pre` past the code so its theme background fills the panel.
            className="my-0 flex h-full min-h-full flex-col rounded-none text-xs [&>pre]:flex-1"
          />
        ) : (
          <pre className={RAW_TEXT_CLASS}>{shown}</pre>
        )}
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    JsonPreview: typeof JsonPreview;
  }
}
