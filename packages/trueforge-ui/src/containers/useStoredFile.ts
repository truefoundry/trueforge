'use client';

import { useAuiState } from '@assistant-ui/react';
import { useMemo } from 'react';

import { useOptionalServer } from '../server/ServerContext.js';
import type { AgentUIServer, FileObject } from '../server/types.js';

export interface StoredFile {
  sessionId: string;
  fileId: string;
  load: () => Promise<FileObject>;
}

let openBatch: { server: AgentUIServer; sessionId: string; ids: Set<string>; files: Promise<FileObject[]> } | undefined;

/** When several attachments mount together, their loads all start before the microtask, so they share one request. */
async function loadStoredFile({
  server,
  sessionId,
  fileId,
}: {
  server: AgentUIServer;
  sessionId: string;
  fileId: string;
}): Promise<FileObject> {
  if (openBatch?.server !== server || openBatch.sessionId !== sessionId) {
    const ids = new Set<string>();
    const files = Promise.resolve().then(() => {
      openBatch = undefined;
      return server.listFiles?.({ sessionId, ids: [...ids] }) ?? [];
    });
    openBatch = { server, sessionId, ids, files };
  }
  openBatch.ids.add(fileId);
  const file = (await openBatch.files).find(({ id }) => id === fileId);
  if (file === undefined) throw new Error('The file is no longer available.');
  return file;
}

/** Set when the attachment's content is on the server; undefined for staged files and older inline messages. */
export function useStoredFile(): StoredFile | undefined {
  const server = useOptionalServer();
  const fileId = useAuiState(s =>
    'fileId' in s.attachment && typeof s.attachment.fileId === 'string' ? s.attachment.fileId : undefined,
  );
  const sessionId = useAuiState(s =>
    'fileSessionId' in s.attachment && typeof s.attachment.fileSessionId === 'string'
      ? s.attachment.fileSessionId
      : undefined,
  );
  return useMemo(
    () =>
      fileId === undefined || sessionId === undefined || server?.listFiles === undefined
        ? undefined
        : { sessionId, fileId, load: () => loadStoredFile({ server, sessionId, fileId }) },
    [server, sessionId, fileId],
  );
}
