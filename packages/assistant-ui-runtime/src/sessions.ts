import { createInflightBySession } from './dedupeInflightBySession.js';
import type { AgentChatServer, Session } from './server/types.js';

const dedupeGetSession = createInflightBySession<Session>();

/** `sessionId` is the assistant-ui thread `remoteId` from `RemoteThreadListAdapter.initialize`. */
export function getSession(server: AgentChatServer, sessionId: string): Promise<Session> {
  return dedupeGetSession({ server, sessionId, start: () => server.getSession({ sessionId }) });
}
