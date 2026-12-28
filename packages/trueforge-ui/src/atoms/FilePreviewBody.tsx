'use client';

import { Icon } from '../icons/Icon.js';
import { useSlot } from '../theme/SlotsProvider.js';
import type { FilePreviewView } from './FilePreviewPanel.js';
import { Spinner } from './primitives/Spinner.js';

export function FilePreviewBody({ name, view }: { name: string; view: FilePreviewView }) {
  const SourceCodeView = useSlot('SourceCodeView');
  const Markdown = useSlot('Markdown');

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

  if (view.status === 'markdown') {
    return (
      <div className="px-4 py-3">
        <Markdown content={view.text} />
      </div>
    );
  }

  return <SourceCodeView code={view.text} language={view.language} />;
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    FilePreviewBody: typeof FilePreviewBody;
  }
}
