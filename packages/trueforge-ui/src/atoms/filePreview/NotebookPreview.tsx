'use client';

import { useMemo } from 'react';

import {
  notebookLanguage,
  parseNotebook,
  pickRichOutput,
  stripAnsi,
  type NotebookCell,
  type NotebookOutput,
} from '../../filePreview/parseNotebook.js';
import { FILE_PREVIEW_HIGHLIGHT_CHAR_LIMIT } from '../../filePreview/readFilePreview.js';
import { sandboxedDocument } from '../../filePreview/sandboxedDocument.js';
import { useSlot, useThemeMode } from '../../theme/SlotsProvider.js';

export type NotebookPreviewProps = {
  text: string;
};

const NOTEBOOK_CELL_LIMIT = 100;
const NOTEBOOK_OUTPUT_CHAR_LIMIT = 20_000;

const OUTPUT_TEXT_CLASS = 'm-0 whitespace-pre-wrap break-words font-mono text-xs text-text-primary';

function clipOutput(text: string): string {
  if (text.length <= NOTEBOOK_OUTPUT_CHAR_LIMIT) return text;
  return `${text.slice(0, NOTEBOOK_OUTPUT_CHAR_LIMIT)}\n... output cut at ${NOTEBOOK_OUTPUT_CHAR_LIMIT.toLocaleString('en-US')} characters`;
}

function outputKey(output: NotebookOutput, index: number): string {
  return `${output.output_type}-${index}`;
}

/** A notebook (.ipynb) as stacked cells with their saved outputs. Files that are not nbformat 4 show as JSON. */
export function NotebookPreview({ text }: NotebookPreviewProps) {
  const Markdown = useSlot('Markdown');
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');
  const JsonPreview = useSlot('JsonPreview');
  const darkTheme = useThemeMode() === 'dark';
  const notebook = useMemo(() => parseNotebook(text), [text]);

  if (notebook == null) return <JsonPreview text={text} lines={false} />;

  const language = notebookLanguage(notebook);
  const cells = notebook.cells.slice(0, NOTEBOOK_CELL_LIMIT);

  const renderOutput = (output: NotebookOutput, index: number) => {
    const key = outputKey(output, index);
    if (output.output_type === 'stream') {
      return (
        <pre key={key} className={OUTPUT_TEXT_CLASS}>
          {clipOutput(output.text)}
        </pre>
      );
    }
    if (output.output_type === 'error') {
      const traceback = output.traceback.length > 0 ? output.traceback.join('\n') : `${output.ename}: ${output.evalue}`;
      return (
        <pre key={key} className={`${OUTPUT_TEXT_CLASS} text-failure-text`}>
          {clipOutput(stripAnsi(traceback))}
        </pre>
      );
    }
    const rich = pickRichOutput(output.data);
    if (rich == null) return null;
    if (rich.kind === 'text') {
      return (
        <pre key={key} className={OUTPUT_TEXT_CLASS}>
          {clipOutput(rich.text)}
        </pre>
      );
    }
    if (rich.kind === 'image') {
      return (
        <img
          key={key}
          src={`data:${rich.mimeType};base64,${rich.base64}`}
          alt="Notebook output"
          className="max-w-full"
        />
      );
    }
    return (
      <iframe
        key={key}
        title="Notebook output"
        // No scripts or same-origin: output HTML is static and cannot reach the chat.
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={sandboxedDocument(rich.html)}
        className="h-80 w-full rounded-md border border-border bg-white"
      />
    );
  };

  const renderCell = (cell: NotebookCell, index: number) => {
    const key = `${cell.cell_type}-${index}`;
    if (cell.cell_type === 'markdown') {
      return (
        <section key={key} className="px-4 py-2">
          <Markdown content={cell.source} />
        </section>
      );
    }
    if (cell.cell_type === 'raw') {
      return (
        <section key={key} className="px-4 py-2">
          <pre className={OUTPUT_TEXT_CLASS}>{cell.source}</pre>
        </section>
      );
    }
    return (
      <section key={key} className="flex flex-col gap-2 px-4 py-2">
        <div className="overflow-hidden rounded-md border border-border">
          {cell.source.length <= FILE_PREVIEW_HIGHLIGHT_CHAR_LIMIT ? (
            <SyntaxHighlighter
              code={cell.source}
              darkTheme={darkTheme}
              className="my-0 rounded-none"
              {...(language != null ? { language } : {})}
            />
          ) : (
            <pre className={`${OUTPUT_TEXT_CLASS} p-3`}>{cell.source}</pre>
          )}
        </div>
        {cell.outputs.length > 0 ? (
          <div className="flex flex-col gap-2 pl-1">{cell.outputs.map(renderOutput)}</div>
        ) : null}
      </section>
    );
  };

  return (
    <div data-slot="aui_notebook-preview" className="py-2">
      {notebook.cells.length > cells.length ? (
        <p className="m-0 mx-4 mb-2 rounded-md bg-secondary-bg px-3 py-2 text-xs text-text-secondary">
          {`Showing the first ${NOTEBOOK_CELL_LIMIT} of ${notebook.cells.length} cells.`}
        </p>
      ) : null}
      {cells.map(renderCell)}
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    NotebookPreview: typeof NotebookPreview;
  }
}
