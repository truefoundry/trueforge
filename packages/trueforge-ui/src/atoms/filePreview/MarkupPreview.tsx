'use client';

import { useState } from 'react';

import { PreviewHeaderControls } from '../../filePreview/PreviewHeaderControls.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { SegmentedControl, type SegmentedControlOption } from '../primitives/SegmentedControl.js';

export type MarkupPreviewProps = {
  name: string;
  kind: 'html' | 'svg' | 'markdown';
  text: string;
};

type ViewMode = 'preview' | 'raw';

const MODES = [
  { value: 'preview', label: 'Preview', icon: 'eye' },
  { value: 'raw', label: 'Raw', icon: 'code' },
] as const satisfies readonly SegmentedControlOption<ViewMode>[];

const RAW_LANGUAGE: Record<MarkupPreviewProps['kind'], string> = {
  html: 'html',
  svg: 'xml',
  markdown: 'markdown',
};

// Read-only Monaco keeps VS Code's line numbers and fold arrows, which long markup needs.
const RAW_EDITOR_OPTIONS = {
  readOnly: true,
  domReadOnly: true,
  lineNumbers: 'on',
  folding: true,
  showFoldingControls: 'always',
  renderLineHighlight: 'none',
  contextmenu: false,
};

/** HTML, SVG and Markdown rendered as a page, with the source one toggle away. */
export function MarkupPreview({ name, kind, text }: MarkupPreviewProps) {
  const Markdown = useSlot('Markdown');
  const MonacoEditorCore = useSlot('MonacoEditorCore');
  const [mode, setMode] = useState<ViewMode>('preview');

  return (
    <>
      <PreviewHeaderControls>
        <SegmentedControl options={MODES} value={mode} onChange={setMode} aria-label="Preview mode" iconOnly />
      </PreviewHeaderControls>
      {mode === 'raw' ? (
        <MonacoEditorCore value={text} language={RAW_LANGUAGE[kind]} height="100%" options={RAW_EDITOR_OPTIONS} />
      ) : kind === 'markdown' ? (
        <div className="h-full overflow-auto px-4 py-3">
          <Markdown content={text} />
        </div>
      ) : (
        <iframe
          title={name}
          // SVG gets no scripts and no same-origin. HTML runs scripts and forms only after the page is opened,
          // with popups off and same-origin omitted so the page cannot read the chat.
          sandbox={kind === 'svg' ? '' : 'allow-scripts allow-forms'}
          referrerPolicy="no-referrer"
          srcDoc={text}
          className="absolute inset-0 h-full w-full border-0 bg-white"
        />
      )}
    </>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    MarkupPreview: typeof MarkupPreview;
  }
}
