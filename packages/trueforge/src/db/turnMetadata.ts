import type { AgentMetadata } from '@truefoundry/trueforge-core/core';

/**
 * Fields a turn needs to stamp gateway metadata, plus the raw inbound request headers.
 * TrueFoundry stores read the headers they care about. Other stores ignore them.
 */
export interface TurnMetadata {
  sessionId: string;
  turnId: string;
  /** Saved agent. Inline sessions have no registry id to stamp. */
  agent?: { id: string; name: string | null };
  requestHeaders?: Record<string, string>;
}

/**
 * A call's tags plus the turn's ids (session, turn, saved agent). Every model call of the turn gets its
 * tags this way.
 */
export function withTurnTags(metadata: AgentMetadata, turnMetadata: TurnMetadata): AgentMetadata {
  return {
    ...metadata,
    'tfg.session_id': turnMetadata.sessionId,
    'tfg.turn_id': turnMetadata.turnId,
    ...(turnMetadata.agent === undefined ? {} : { 'tfg.agent_id': turnMetadata.agent.id }),
  };
}
