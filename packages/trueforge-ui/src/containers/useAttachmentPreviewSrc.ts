'use client';

import { useAuiState } from '@assistant-ui/react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useState } from 'react';

import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { useStoredFile } from './useStoredFile.js';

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

function useStoredImageSrc(enabled: boolean): string | undefined {
  const storedFile = useStoredFile();
  const fileId = storedFile?.fileId;
  const [loaded, setLoaded] = useState<{ fileId: string; src: string } | undefined>(undefined);
  const { data: src } = useQuery(
    {
      queryKey: queryKeys.files.src({ sessionId: storedFile?.sessionId ?? '', fileId: storedFile?.fileId ?? '' }),
      queryFn:
        !enabled || storedFile === undefined
          ? skipToken
          : async () => {
              const file = await storedFile.load();
              return file.type === 'url' ? file.url : file.data;
            },
    },
    useServerQueryClient(),
  );

  useEffect(() => {
    if (fileId === undefined || src === undefined) return undefined;
    let active = true;
    // When the object is missing or its URL has expired, the load fails and the file chip stays.
    // When a stale URL is replaced, the current image stays until the new one loads, so it does not flicker.
    const image = new Image();
    image.onload = () => {
      if (active) setLoaded({ fileId, src });
    };
    image.src = src;
    return () => {
      active = false;
    };
  }, [fileId, src]);

  return src !== undefined && loaded?.fileId === fileId ? loaded?.src : undefined;
}

/** Preview URL for staged composer files (object URL) or sent message attachments (data URI or download URL). */
export function useAttachmentPreviewSrc(): string | undefined {
  const type = useAuiState(s => s.attachment.type);
  const contentType = useAuiState(s => s.attachment.contentType);
  const file = useAuiState(s => ('file' in s.attachment ? s.attachment.file : undefined));
  const contentSrc = useAuiState(s => {
    if (!isImageAttachment(s.attachment.type, s.attachment.contentType)) return undefined;
    const imagePart = s.attachment.content?.find(part => part.type === 'image');
    if (imagePart?.type === 'image' && imagePart.image) return imagePart.image;
    return undefined;
  });

  const image = isImageAttachment(type, contentType);
  const fileSrc = useFileObjectUrl(image ? file : undefined);
  const storedSrc = useStoredImageSrc(image);
  if (!image) return undefined;
  return fileSrc ?? contentSrc ?? storedSrc;
}
