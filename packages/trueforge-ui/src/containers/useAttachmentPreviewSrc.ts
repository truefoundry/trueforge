'use client';

import { useAuiState } from '@assistant-ui/react';
import { useEffect, useLayoutEffect, useState } from 'react';

import { useOptionalServer } from '../server/ServerContext.js';

export function isImageAttachment(type: string, contentType?: string): boolean {
  return type === 'image' || (contentType?.startsWith('image/') ?? false);
}

function useFileObjectUrl(file: File | undefined): string | undefined {
  const [src, setSrc] = useState<string | undefined>(undefined);

  // Before paint, so an image chip does not first render as a file chip.
  useLayoutEffect(() => {
    if (!file) {
      setSrc(undefined);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    setSrc(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  return src;
}

function useStoredAttachmentObjectUrl(input: {
  attachmentId: string | undefined;
  enabled: boolean;
  sessionId: string | undefined;
}): string | undefined {
  const server = useOptionalServer();
  const [src, setSrc] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (
      !input.enabled ||
      input.attachmentId === undefined ||
      input.sessionId === undefined ||
      server?.getAttachmentContent === undefined
    ) {
      setSrc(undefined);
      return;
    }

    let active = true;
    let objectUrl: string | undefined;
    void server
      .getAttachmentContent({ sessionId: input.sessionId, attachmentId: input.attachmentId })
      .then(blob => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setSrc(undefined);
      });

    return () => {
      active = false;
      if (objectUrl !== undefined) URL.revokeObjectURL(objectUrl);
    };
  }, [input.attachmentId, input.enabled, input.sessionId, server]);

  return src;
}

/** Preview URL for staged composer files (object URL) or sent message attachments (data URI). */
export function useAttachmentPreviewSrc(): string | undefined {
  const type = useAuiState(s => s.attachment.type);
  const contentType = useAuiState(s => s.attachment.contentType);
  const file = useAuiState(s => ('file' in s.attachment ? s.attachment.file : undefined));
  const attachmentId = useAuiState(s =>
    'attachmentId' in s.attachment && typeof s.attachment.attachmentId === 'string'
      ? s.attachment.attachmentId
      : undefined,
  );
  const sessionId = useAuiState(s =>
    'attachmentSessionId' in s.attachment && typeof s.attachment.attachmentSessionId === 'string'
      ? s.attachment.attachmentSessionId
      : undefined,
  );
  const contentSrc = useAuiState(s => {
    if (!isImageAttachment(s.attachment.type, s.attachment.contentType)) return undefined;
    const imagePart = s.attachment.content?.find(part => part.type === 'image');
    if (imagePart?.type === 'image' && imagePart.image) return imagePart.image;
    return undefined;
  });

  const image = isImageAttachment(type, contentType);
  const fileSrc = useFileObjectUrl(image ? file : undefined);
  const storedSrc = useStoredAttachmentObjectUrl({ attachmentId, enabled: image, sessionId });
  if (!image) return undefined;
  return fileSrc ?? contentSrc ?? storedSrc;
}
