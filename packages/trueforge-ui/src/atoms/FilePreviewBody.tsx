'use client';

import { FILE_PREVIEW_HIGHLIGHT_CHAR_LIMIT } from '../filePreview/readFilePreview.js';
import { Icon } from '../icons/Icon.js';
import { useSlot, useThemeMode } from '../theme/SlotsProvider.js';
import type { FilePreviewView } from './FilePreviewPanel.js';
import { Spinner } from './primitives/Spinner.js';

export function FilePreviewBody({ name, view }: { name: string; view: FilePreviewView }) {
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');
  const Markdown = useSlot('Markdown');
  const DelimitedTablePreview = useSlot('DelimitedTablePreview');
  const JsonPreview = useSlot('JsonPreview');
  const NotebookPreview = useSlot('NotebookPreview');
  const SpreadsheetPreview = useSlot('SpreadsheetPreview');
  const DocxPreview = useSlot('DocxPreview');
  const MermaidDiagram = useSlot('MermaidDiagram');
  const darkTheme = useThemeMode() === 'dark';

  if (view.status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center text-text-secondary">
        <Spinner size={20} />
      </div>
    );
  }

  // Binary, empty, or oversized files: the header already names the file, so only the icon and reason show.
  if (view.status === 'unavailable') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Icon name="file" size={48} className="text-text-secondary" />
        <span className="text-sm text-text-secondary">{view.message}</span>
      </div>
    );
  }

  if (view.status === 'error') {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-text-secondary">
        {view.message}
      </div>
    );
  }

  if (view.status === 'media') {
    if (view.media === 'image') {
      return (
        <div className="flex h-full items-center justify-center p-4">
          <img src={view.objectUrl} alt={name} className="max-h-full max-w-full object-contain" />
        </div>
      );
    }
    if (view.media === 'audio') {
      return (
        <div className="flex h-full items-center justify-center p-6">
          <audio controls src={view.objectUrl} aria-label={name} className="w-full max-w-xl" />
        </div>
      );
    }
    if (view.media === 'video') {
      return (
        <div className="flex h-full items-center justify-center p-4">
          <video controls src={view.objectUrl} aria-label={name} className="max-h-full max-w-full" />
        </div>
      );
    }
    return (
      <iframe
        title={name}
        src={`${view.objectUrl}#toolbar=0&navpanes=0`}
        className="absolute inset-0 h-full w-full border-0"
      />
    );
  }

  if (view.status === 'svg') {
    return (
      <iframe
        title={name}
        // Scripts and same-origin stay omitted so SVG cannot run with the chat origin.
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={view.text}
        className="absolute inset-0 h-full w-full border-0 bg-white"
      />
    );
  }

  if (view.status === 'html') {
    return (
      <iframe
        title={name}
        // Scripts and forms run only after the page is opened. Popups stay off, and same-origin is omitted so the page cannot read the chat.
        sandbox="allow-scripts allow-forms"
        referrerPolicy="no-referrer"
        srcDoc={view.text}
        className="absolute inset-0 h-full w-full border-0 bg-white"
      />
    );
  }

  if (view.status === 'table') {
    return <DelimitedTablePreview text={view.text} delimiter={view.delimiter} />;
  }

  if (view.status === 'json') {
    return <JsonPreview text={view.text} lines={view.lines} />;
  }

  if (view.status === 'notebook') {
    return <NotebookPreview text={view.text} />;
  }

  if (view.status === 'mermaid') {
    return (
      <div className="p-4">
        <MermaidDiagram code={view.text} darkTheme={darkTheme} />
      </div>
    );
  }

  if (view.status === 'document') {
    return view.format === 'xlsx' ? (
      <SpreadsheetPreview blob={view.blob} />
    ) : (
      <DocxPreview name={name} blob={view.blob} />
    );
  }

  if (view.status === 'markdown') {
    return (
      <div className="px-4 py-3">
        <Markdown content={view.text} />
      </div>
    );
  }

  if (view.language != null && view.text.length <= FILE_PREVIEW_HIGHLIGHT_CHAR_LIMIT) {
    return (
      <SyntaxHighlighter
        code={view.text}
        language={view.language}
        showLineNumbers
        darkTheme={darkTheme}
        // Stretch the highlighted `pre` past the code so its theme background fills the panel.
        className="my-0 flex h-full min-h-full flex-col rounded-none [&>pre]:flex-1"
      />
    );
  }

  return (
    <pre className="m-0 min-h-full whitespace-pre-wrap break-words p-4 font-mono text-sm text-text-primary">
      {view.text}
    </pre>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    FilePreviewBody: typeof FilePreviewBody;
  }
}
