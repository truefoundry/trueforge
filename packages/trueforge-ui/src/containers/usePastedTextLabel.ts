'use client';

import { isPastedTextAttachmentName } from '@/utils/attachments.js';
import { useAuiState } from '@assistant-ui/react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import type { FileObject } from '../server/types.js';
import { useStoredFile } from './useStoredFile.js';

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

async function readStoredFilePrefix(file: FileObject): Promise<string | undefined> {
  if (file.type === 'inline') return decodeDataUriPrefix(file.data);
  const response = await fetch(file.url, { headers: { Range: `bytes=0-${String(READ_BYTES - 1)}` } });
  if (!response.ok) throw new Error(`Couldn't load the pasted text (${String(response.status)})`);
  return response.text();
}

export interface PastedTextLabel {
  /** Undefined for other files, or when the text could not be loaded. */
  label: string | undefined;
  loading: boolean;
}

/** Content snippet for pasted text attachments (staged File, sent data URI or saved file). */
export function usePastedTextLabel(): PastedTextLabel {
  const name = useAuiState(s => s.attachment.name);
  const file = useAuiState(s => ('file' in s.attachment ? s.attachment.file : undefined));
  const data = useAuiState(s => {
    const filePart = s.attachment.content?.find(part => part.type === 'file');
    return filePart?.type === 'file' ? filePart.data : undefined;
  });
  const isPasted = isPastedTextAttachmentName(name);
  const [fileLabel, setFileLabel] = useState<string | undefined>(undefined);
  const storedFile = useStoredFile();
  const loadsStored = isPasted && storedFile !== undefined;
  const { data: storedLabel, isPending } = useQuery(
    {
      queryKey: queryKeys.files.label({ sessionId: storedFile?.sessionId ?? '', fileId: storedFile?.fileId ?? '' }),
      queryFn: loadsStored
        ? async () => toLabel((await readStoredFilePrefix(await storedFile.load())) ?? '') ?? null
        : skipToken,
      // Saved files never change.
      staleTime: Infinity,
    },
    useServerQueryClient(),
  );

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

  if (!isPasted) return { label: undefined, loading: false };
  if (loadsStored) return { label: storedLabel ?? undefined, loading: isPending };
  const decoded = data == null ? undefined : decodeDataUriPrefix(data);
  return { label: fileLabel ?? (decoded == null ? undefined : toLabel(decoded)), loading: false };
}
