'use client';

import { convertDocx } from '../../filePreview/convertDocx.js';
import { sandboxedDocument } from '../../filePreview/sandboxedDocument.js';
import { usePreviewParse } from '../../filePreview/usePreviewParse.js';
import { Spinner } from '../primitives/Spinner.js';

export type DocxPreviewProps = {
  name: string;
  blob: Blob;
};

/** A Word document converted to HTML in a script-free frame. Fonts, columns and page layout are approximate. */
export function DocxPreview({ name, blob }: DocxPreviewProps) {
  const parsed = usePreviewParse({ input: blob, parse: convertDocx });

  if (parsed.status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center text-text-secondary">
        <Spinner size={20} />
      </div>
    );
  }
  if (parsed.status === 'failed') {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-text-secondary">
        No preview available
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="m-0 shrink-0 border-b border-border bg-secondary-bg px-4 py-2 text-xs text-text-secondary">
        Layout is approximate. Download the file to see the original.
      </p>
      <iframe
        title={name}
        // Scripts and same-origin stay omitted so a document cannot run with the chat origin.
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={sandboxedDocument(parsed.value)}
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    DocxPreview: typeof DocxPreview;
  }
}
