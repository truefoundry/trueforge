import type { RemoteThreadMetadata } from '@assistant-ui/core';

import { draftSessionTitle } from './draft/agentSpec.js';
import type { AgentSpec, Session } from './server/types.js';

/**
 * Title for a session row in a mixed (draft + named) thread list.
 * Mutable sessions use draftSessionTitle (optionally falling back to
 * `defaultAgentSpec`); named sessions use title → agentName → id.
 */
export function sessionDisplayTitle(session: Session, defaultAgentSpec?: AgentSpec): string {
  if (session.isMutable) {
    const agentSpec = session.agentSpec ?? defaultAgentSpec;
    if (agentSpec != null) {
      return draftSessionTitle({
        agentSpec,
        ...(session.title === undefined ? {} : { title: session.title }),
      });
    }
  }
  return session.title ?? session.agentName ?? session.id;
}

/** When renames or spec edits bump `updatedAt`, list order and age still follow the last finished turn. */
export function sessionLastMessageAt(session: Pick<Session, 'updatedAt' | 'lastTurnDetails'>): string {
  return session.lastTurnDetails?.state.completedAt ?? session.updatedAt;
}

/** Map a Session DTO onto RemoteThreadMetadata (mutability + display name in custom). */
export function sessionToThreadMetadata(session: Session, title: string | undefined): RemoteThreadMetadata {
  return {
    status: 'regular',
    remoteId: session.id,
    title,
    lastMessageAt: new Date(sessionLastMessageAt(session)),
    custom: {
      isMutable: session.isMutable,
      ...(session.agentName != null ? { agentName: session.agentName } : {}),
      ...(session.lastTurnDetails != null ? { lastTurnStatus: session.lastTurnDetails.state.status } : {}),
      // Pass-through so hosts can read builder intent (`is_create_agent`) without a getSession round-trip.
      ...(session.metadata != null && Object.keys(session.metadata).length > 0 ? { metadata: session.metadata } : {}),
    },
  };
}
