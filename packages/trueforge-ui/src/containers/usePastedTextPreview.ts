'use client';

import { dataUriToBlob, isPastedTextAttachmentName } from '@/utils/attachments.js';
import { useAuiState } from '@assistant-ui/react';

import { useOptionalFilePreview } from '../filePreview/FilePreviewContext.js';
import type { FileObject } from '../server/types.js';
import { useStoredFile } from './useStoredFile.js';

const PASTED_TEXT_PREVIEW_NAME = 'Pasted text';

async function readStoredFile(file: FileObject): Promise<Blob | undefined> {
  if (file.type === 'inline') return dataUriToBlob(file.data);
  const response = await fetch(file.url);
  if (!response.ok) throw new Error(`Couldn't load the pasted text (${String(response.status)})`);
  return response.blob();
}

/** Opens a pasted-text attachment in the file preview panel; undefined for other attachments or when no panel is mounted. */
export function usePastedTextPreview(): (() => void) | undefined {
  const preview = useOptionalFilePreview();
  const id = useAuiState(s => s.attachment.id);
  const name = useAuiState(s => s.attachment.name);
  const file = useAuiState(s => ('file' in s.attachment ? s.attachment.file : undefined));
  const data = useAuiState(s => {
    const filePart = s.attachment.content?.find(part => part.type === 'file');
    return filePart?.type === 'file' ? filePart.data : undefined;
  });

  const storedFile = useStoredFile();

  if (preview == null || !isPastedTextAttachmentName(name)) return undefined;

  // Staged attachments keep the File; older sent messages keep the data URI. A saved file is requested on
  // every open, so its download URL has not expired.
  const turnId = `attachment:${id}`;
  const load = async (): Promise<Blob> => {
    const blob =
      storedFile === undefined
        ? (file ?? (data == null ? undefined : dataUriToBlob(data)))
        : await readStoredFile(await storedFile.load());
    if (blob == null) throw new Error('The pasted text is no longer available.');
    return blob;
  };
  return () => {
    preview.open({ name: PASTED_TEXT_PREVIEW_NAME, path: name, turnId, load });
  };
}
