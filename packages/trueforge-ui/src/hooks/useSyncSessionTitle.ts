'use client';

import { useThreadIsRunning } from '@assistant-ui/core/react';
import { useEffect, useRef } from 'react';

import { useAui, useAuiState } from '../assistant-ui.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { useOptionalServer } from '../server/ServerContext.js';
import { fetchSessionDetail, invalidateSessionLists } from '../server/sessionQueries.js';

/**
 * The server writes the session title when the first turn is created, before the
 * model replies. assistant-ui skips its own trigger because we initialize the
 * session first, so refresh the blank sidebar row when the user message id
 * changes to the server turn id. If that id never changes, refresh when the turn ends.
 * A turn-accepted read can still see a pre-title cache entry, so finished-turn
 * retries once when the row is still blank.
 */
export function useSyncSessionTitle(): void {
  const aui = useAui();
  const server = useOptionalServer();
  const queryClient = useServerQueryClient();
  const remoteId = useAuiState(s => s.threadListItem.remoteId);
  const title = useAuiState(s => s.threadListItem.title);
  const firstUserMessageId = useAuiState(s => s.thread.messages.find(message => message.role === 'user')?.id);
  const isRunning = useThreadIsRunning();
  const wasRunningRef = useRef(false);
  const prevRemoteIdRef = useRef(remoteId);
  const seenUserMessageIdRef = useRef(firstUserMessageId);
  const attemptedOnAcceptRemoteIdRef = useRef<string | undefined>(undefined);
  const attemptedOnFinishRemoteIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    // Leaving a running thread for an idle one flips `isRunning` without that session finishing a turn.
    const switchedSession = prevRemoteIdRef.current !== remoteId;
    prevRemoteIdRef.current = remoteId;
    const finishedTurn = !switchedSession && wasRunningRef.current && !isRunning;
    wasRunningRef.current = isRunning;
    // The optimistic user message uses a client turn id. It changes once
    // `turn.created` arrives, which is after the title write has committed.
    const previousUserMessageId = seenUserMessageIdRef.current;
    seenUserMessageIdRef.current = firstUserMessageId;
    const turnAccepted =
      !switchedSession &&
      isRunning &&
      previousUserMessageId != null &&
      firstUserMessageId != null &&
      previousUserMessageId !== firstUserMessageId;
    if (switchedSession) {
      attemptedOnAcceptRemoteIdRef.current = undefined;
      attemptedOnFinishRemoteIdRef.current = undefined;
    }

    if ((!turnAccepted && !finishedTurn) || remoteId == null) {
      return;
    }
    // History rows already carry a title; only fill blank / "new" local rows.
    if (title != null && title.trim() !== '') {
      return;
    }
    if (turnAccepted) {
      if (attemptedOnAcceptRemoteIdRef.current === remoteId) {
        return;
      }
      attemptedOnAcceptRemoteIdRef.current = remoteId;
    } else if (attemptedOnFinishRemoteIdRef.current === remoteId) {
      return;
    } else {
      attemptedOnFinishRemoteIdRef.current = remoteId;
    }

    // Bind now so the deferred call targets the row that just finished, not whichever is active later.
    const item = aui.threadListItem();
    const sessionId = remoteId;
    // createSession can leave an untitled detail in the query cache; force a fresh
    // read so generateTitle does not stream an empty title from that snapshot.
    // The scope types `generateTitle` as void, but the runtime returns a promise;
    // chaining through `then` adopts it so a rejection is still swallowed.
    void Promise.resolve()
      .then(async () => {
        if (server != null) {
          await fetchSessionDetail({ queryClient, server, sessionId, fresh: true });
        }
        await Promise.resolve(item.generateTitle());
      })
      .then(() => invalidateSessionLists(queryClient))
      .catch(() => undefined);
  }, [aui, firstUserMessageId, isRunning, queryClient, remoteId, server, title]);
}
