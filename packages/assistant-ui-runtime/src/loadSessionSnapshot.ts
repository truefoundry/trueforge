import type { AgentChatServer } from './server/types.js';

import { buildSnapshotFromSessionEvents } from './convertTurnMessages.js';
import { createInflightBySession } from './dedupeInflightBySession.js';
import { getSession } from './sessions.js';
import type { SessionSnapshot } from './sessionSnapshot.js';

const dedupeLoad = createInflightBySession<SessionSnapshot>();

/**
 * When React Strict Mode or overlapping fetch/load paths open the same session at once, they share
 * one getSession + listEvents load. After a server swap, the new server gets its own load so it
 * never receives the previous account's transcript.
 *
 * `onProgress` is called after each complete turn is ingested so the caller
 * can update the UI progressively while history is being processed.
 */
export function loadSessionSnapshot(
  server: AgentChatServer,
  sessionId: string,
  onProgress?: (snap: SessionSnapshot) => void,
): Promise<SessionSnapshot> {
  return dedupeLoad({
    server,
    sessionId,
    start: () =>
      getSession(server, sessionId).then(() => buildSnapshotFromSessionEvents(server, sessionId, onProgress)),
  });
}
