import type { RemoteThreadMetadata } from '@assistant-ui/core';

import type { Session } from './server/types.js';

/**
 * Stored session title for a thread-list row. Untitled sessions stay untitled so
 * the chat UI can show "New Chat" and useSyncSessionTitle can load the
 * server-derived first-turn title; agentName / model / id fallbacks would look
 * like a real title and skip that sync.
 */
export function sessionDisplayTitle(session: Session): string | undefined {
  if (session.title != null && session.title.trim() !== '') {
    return session.title;
  }
  return undefined;
}

/** Map a Session DTO onto RemoteThreadMetadata (mutability + display name in custom). */
export function sessionToThreadMetadata(session: Session, title: string | undefined): RemoteThreadMetadata {
  return {
    status: 'regular',
    remoteId: session.id,
    title,
    lastMessageAt: new Date(session.updatedAt),
    custom: {
      isMutable: session.isMutable,
      ...(session.agentName != null && session.agentName.length > 0 ? { agentName: session.agentName } : {}),
      ...(session.lastTurnDetails != null ? { lastTurnStatus: session.lastTurnDetails.state.status } : {}),
      // Pass-through so hosts can read builder intent (`is_create_agent`) without a getSession round-trip.
      ...(session.metadata != null && Object.keys(session.metadata).length > 0 ? { metadata: session.metadata } : {}),
    },
  };
}
