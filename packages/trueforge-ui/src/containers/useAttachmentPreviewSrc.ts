'use client';

import { useAuiState } from '@assistant-ui/react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useState } from 'react';

import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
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

/** When several images mount together, their queries all start before the microtask, so they share one request. */
async function loadAttachmentUrl({
  server,
  sessionId,
  attachmentId,
}: {
  server: AgentUIServer;
  sessionId: string;
  attachmentId: string;
}): Promise<string | null> {
  if (openBatch?.server !== server || openBatch.sessionId !== sessionId) {
    const ids = new Set<string>();
    const attachments = Promise.resolve().then(() => {
      openBatch = undefined;
      return server.listAttachments?.({ sessionId, attachmentIds: [...ids] }) ?? [];
    });
    openBatch = { server, sessionId, ids, attachments };
  }
  openBatch.ids.add(attachmentId);
  return (await openBatch.attachments).find(attachment => attachment.id === attachmentId)?.signedUrl ?? null;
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
  const queryClient = useServerQueryClient();
  const [loaded, setLoaded] = useState<{ attachmentId: string; url: string } | undefined>(undefined);

  const { data: url } = useQuery(
    {
      queryKey: queryKeys.attachments.url({ sessionId: sessionId ?? '', attachmentId: attachmentId ?? '' }),
      queryFn:
        !enabled || attachmentId === undefined || sessionId === undefined || server == null
          ? skipToken
          : () => loadAttachmentUrl({ server, sessionId, attachmentId }),
    },
    queryClient,
  );

  useEffect(() => {
    if (attachmentId === undefined || url == null) return;

    let active = true;
    // When the object is missing or the URL has expired, the load fails and the file chip stays.
    const image = new Image();
    image.onload = () => {
      if (active) setLoaded({ attachmentId, url });
    };
    image.src = url;

    return () => {
      active = false;
    };
  }, [attachmentId, url]);

  // When a stale URL is refetched, the loaded image stays until the new URL loads, so it does not flicker.
  return url != null && loaded?.attachmentId === attachmentId ? loaded?.url : undefined;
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
