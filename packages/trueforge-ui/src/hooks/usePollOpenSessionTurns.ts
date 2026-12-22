'use client';

import { useThreadIsRunning } from '@assistant-ui/core/react';
import { useTrueForgeSyncLatestTurn } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback } from 'react';

import { useAuiState } from '../assistant-ui.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { useOptionalServer } from '../server/ServerContext.js';
import { fetchSessionDetail } from '../server/sessionQueries.js';
import { useSessionListStatusPoll } from './useSessionListStatusPoll.js';

/** How often an open, idle chat checks for a turn it did not start. */
export const OPEN_SESSION_TURN_POLL_MS = 10_000;

function lastAssistantRequiresAction(messages: readonly { role: string; status?: { type: string } }[]): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message == null || message.role !== 'assistant') continue;
    return message.status?.type === 'requires-action';
  }
  return false;
}

/**
 * While this chat is open and its last turn has finished, notice turns started
 * elsewhere (a Slack reply, another tab) and load them. Paused and running turns
 * are already owned by the live stream, so those do not poll.
 */
export function usePollOpenSessionTurns(): void {
  const server = useOptionalServer();
  const queryClient = useServerQueryClient();
  const syncLatestTurn = useTrueForgeSyncLatestTurn();
  const sessionId = useAuiState(state => state.threadListItem.remoteId);
  const isLoading = useAuiState(state => state.thread.isLoading);
  const isRunning = useThreadIsRunning();
  const paused = useAuiState(state => lastAssistantRequiresAction(state.thread.messages));

  const enabled =
    server != null &&
    syncLatestTurn != null &&
    sessionId != null &&
    sessionId.length > 0 &&
    !isLoading &&
    !isRunning &&
    !paused;

  useSessionListStatusPoll({
    intervalMs: enabled ? OPEN_SESSION_TURN_POLL_MS : null,
    poll: useCallback(async () => {
      if (server == null || sessionId == null || syncLatestTurn == null) return;
      try {
        // `fresh` bypasses the 30s session-detail cache, which would otherwise
        // keep reporting the turn this chat already shows.
        const session = await fetchSessionDetail({ queryClient, server, sessionId, fresh: true });
        const turnId = session.lastTurnDetails?.id;
        if (turnId == null) return;
        await syncLatestTurn(turnId);
      } catch {
        // Keep the transcript on screen; the next tick tries again.
      }
    }, [queryClient, server, sessionId, syncLatestTurn]),
  });
}
