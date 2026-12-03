import type { AgentChatServer } from './server/types.js';

/**
 * When Strict Mode or overlapping loads ask for the same session at once, they share one request.
 * When the host swaps servers (e.g. an account switch) mid-request, the new server starts its own
 * request instead of reusing the old account's response, so requests are keyed by server too.
 */

// WeakMap
// key: server object (AgentChatServer)
// value: Map
//          key: sessionId (string)
//          value: the in-flight Promise for that session
export function createInflightBySession<T>(): (options: {
  server: AgentChatServer;
  sessionId: string;
  start: () => Promise<T>;
}) => Promise<T> {
  // WeakMap holds its keys weakly. When a server object is no longer used,
  // for example after an account switch, the server and its bucket can be garbage collected.
  // Nothing leaks
  const bySession = new WeakMap<AgentChatServer, Map<string, Promise<T>>>();

  return ({ server, sessionId, start }) => {
    let inflight = bySession.get(server);
    if (inflight == null) {
      inflight = new Map();
      bySession.set(server, inflight);
    }
    const sessions = inflight;
    const pending = sessions.get(sessionId);
    if (pending != null) {
      return pending;
    }

    const request: Promise<T> = start().finally(() => {
      if (sessions.get(sessionId) === request) {
        sessions.delete(sessionId);
      }
    });
    sessions.set(sessionId, request);
    return request;
  };
}
