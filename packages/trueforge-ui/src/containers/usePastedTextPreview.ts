'use client';

import { dataUriToBlob, isPastedTextAttachmentName } from '@/utils/attachments.js';
import { useAuiState } from '@assistant-ui/react';

import { useOptionalFilePreview } from '../filePreview/FilePreviewContext.js';

const PASTED_TEXT_PREVIEW_NAME = 'Pasted text';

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

  if (preview == null || !isPastedTextAttachmentName(name)) return undefined;

  // Staged attachments keep the File; once sent, only the data URI remains.
  const turnId = `attachment:${id}`;
  const load = (): Promise<Blob> => {
    const blob = file ?? (data == null ? undefined : dataUriToBlob(data));
    return blob == null ? Promise.reject(new Error('The pasted text is no longer available.')) : Promise.resolve(blob);
  };
  return () => {
    preview.open({ name: PASTED_TEXT_PREVIEW_NAME, path: name, turnId, load });
  };
}
