/**
 * Fields a turn needs to stamp gateway metadata, plus the raw inbound request headers.
 * TrueFoundry stores read the headers they care about. Other stores never forward them.
 */
export interface TurnMetadata {
  sessionId: string;
  turnId: string;
  /** Saved agent. Inline sessions have no registry id to stamp. */
  agent?: { id: string; name: string | null };
  requestHeaders?: Record<string, string>;
}

/**
 * Plain correlation headers for model providers outside the TrueFoundry gateway, so a proxy such as
 * LiteLLM can group a session's calls. Inbound request headers are never forwarded.
 */
export function turnCorrelationHeaders(turnMetadata: TurnMetadata | undefined): Record<string, string> {
  if (turnMetadata === undefined) {
    return {};
  }
  const headers: Record<string, string> = {
    'x-tfg-session-id': turnMetadata.sessionId,
    'x-tfg-turn-id': turnMetadata.turnId,
  };
  const { agent } = turnMetadata;
  if (agent !== undefined) {
    headers['x-tfg-agent-id'] = agent.id;
    if (agent.name !== null) {
      headers['x-tfg-agent-name'] = agent.name;
    }
  }
  return headers;
}
