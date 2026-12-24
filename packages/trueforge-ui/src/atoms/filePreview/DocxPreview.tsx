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
    <iframe
      title={name}
      // Scripts and same-origin stay omitted so a document cannot run with the chat origin.
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={sandboxedDocument(parsed.value)}
      className="absolute inset-0 h-full w-full border-0 bg-white"
    />
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    DocxPreview: typeof DocxPreview;
  }
}
