'use client';

import { useAuiState } from '@assistant-ui/react';
import { useEffect, useLayoutEffect, useState } from 'react';

import { useOptionalServer } from '../server/ServerContext.js';
import type { AgentUIServer, SessionAttachment } from '../server/types.js';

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

let openBatch:
  { server: AgentUIServer; sessionId: string; ids: Set<string>; attachments: Promise<SessionAttachment[]> } | undefined;

/** When several images mount together, their effects all run before the microtask, so they share one request. */
async function loadAttachmentUrl({
  server,
  sessionId,
  attachmentId,
}: {
  server: AgentUIServer;
  sessionId: string;
  attachmentId: string;
}): Promise<string | undefined> {
  if (openBatch?.server !== server || openBatch.sessionId !== sessionId) {
    const ids = new Set<string>();
    const attachments = Promise.resolve().then(() => {
      openBatch = undefined;
      return server.listAttachments?.({ sessionId, attachmentIds: [...ids] }) ?? [];
    });
    openBatch = { server, sessionId, ids, attachments };
  }
  openBatch.ids.add(attachmentId);
  return (await openBatch.attachments).find(attachment => attachment.id === attachmentId)?.s3Url;
}

function useStoredAttachmentUrl({
  attachmentId,
  enabled,
  sessionId,
}: {
  attachmentId: string | undefined;
  enabled: boolean;
  sessionId: string | undefined;
}): string | undefined {
  const server = useOptionalServer();
  const [src, setSrc] = useState<string | undefined>(undefined);

  useEffect(() => {
    setSrc(undefined);
    if (!enabled || attachmentId === undefined || sessionId === undefined || server == null) return;

    let active = true;
    void loadAttachmentUrl({ server, sessionId, attachmentId })
      .then(url => {
        if (!active || url === undefined) return;
        // When the object is missing or the URL has expired, the load fails and the file chip stays.
        const image = new Image();
        image.onload = () => {
          if (active) setSrc(url);
        };
        image.src = url;
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [attachmentId, enabled, sessionId, server]);

  return src;
}

/** Preview URL for staged composer files (object URL) or sent message attachments (data URI or download URL). */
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
  const storedSrc = useStoredAttachmentUrl({ attachmentId, enabled: image, sessionId });
  if (!image) return undefined;
  return fileSrc ?? contentSrc ?? storedSrc;
}
