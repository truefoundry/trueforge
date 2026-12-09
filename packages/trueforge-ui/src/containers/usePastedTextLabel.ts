'use client';

import { isPastedTextAttachmentName } from '@/utils/attachments.js';
import { useAuiState } from '@assistant-ui/react';
import { useEffect, useState } from 'react';

const LABEL_CHARS = 10;
// This is kept to limit the amount of data we read from the bytes64 data, otherwise if we read the whole file, it will be too slow.
const READ_BYTES = 255;

function toLabel(raw: string): string | undefined {
  const snippet = raw.trim().slice(0, LABEL_CHARS);
  return snippet ? `${snippet}…` : undefined;
}

/** When a sent message is rebuilt, only the data URI remains, so we decode just its leading base64 chunk. */
function decodeDataUriPrefix(data: string): string | undefined {
  const start = data.indexOf(',') + 1;
  const payload = data.slice(start, start + (READ_BYTES / 3) * 4);
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(payload), char => char.charCodeAt(0)));
  } catch {
    return undefined;
  }
}

function readFilePrefix(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read pasted text.'));
    };
    // it will take constant time to read the file, no matter how big the file is
    reader.readAsText(file.slice(0, READ_BYTES));
  });
}

/** Content snippet for pasted text attachments (staged File or sent data URI); undefined for other files. */
export function usePastedTextLabel(): string | undefined {
  const name = useAuiState(s => s.attachment.name);
  const file = useAuiState(s => ('file' in s.attachment ? s.attachment.file : undefined));
  const data = useAuiState(s => {
    const filePart = s.attachment.content?.find(part => part.type === 'file');
    return filePart?.type === 'file' ? filePart.data : undefined;
  });
  const isPasted = isPastedTextAttachmentName(name);
  const [fileLabel, setFileLabel] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!isPasted || !file) {
      setFileLabel(undefined);
      return;
    }
    let cancelled = false;
    void readFilePrefix(file)
      .then(raw => {
        if (!cancelled) setFileLabel(toLabel(raw));
      })
      .catch(() => {
        if (!cancelled) setFileLabel(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [file, isPasted]);

  if (!isPasted) return undefined;
  const decoded = data == null ? undefined : decodeDataUriPrefix(data);
  return fileLabel ?? (decoded == null ? undefined : toLabel(decoded));
}
