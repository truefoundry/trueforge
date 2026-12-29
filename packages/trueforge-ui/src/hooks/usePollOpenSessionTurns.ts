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

/**
 * While this chat is open and no live stream is attached, notice turns started
 * elsewhere (a Slack reply, another tab) and turns whose status moved on without
 * this client (approved elsewhere, dropped stream), and load them. A turn the live
 * stream is following does not poll. A paused turn does, since nothing streams it.
 */
export function usePollOpenSessionTurns(): void {
  const server = useOptionalServer();
  const queryClient = useServerQueryClient();
  const syncLatestTurn = useTrueForgeSyncLatestTurn();
  const sessionId = useAuiState(state => state.threadListItem.remoteId);
  const isLoading = useAuiState(state => state.thread.isLoading);
  const isRunning = useThreadIsRunning();

  const enabled =
    server != null && syncLatestTurn != null && sessionId != null && sessionId.length > 0 && !isLoading && !isRunning;

  useSessionListStatusPoll({
    intervalMs: enabled ? OPEN_SESSION_TURN_POLL_MS : null,
    poll: useCallback(async () => {
      if (server == null || sessionId == null || syncLatestTurn == null) return;
      try {
        // `fresh` bypasses the 30s session-detail cache, which would otherwise
        // keep reporting the turn this chat already shows.
        const session = await fetchSessionDetail({ queryClient, server, sessionId, fresh: true });
        const lastTurn = session.lastTurnDetails;
        if (lastTurn == null) return;
        await syncLatestTurn(lastTurn.id, lastTurn.state.status);
      } catch {
        // Keep the transcript on screen; the next tick tries again.
      }
    }, [queryClient, server, sessionId, syncLatestTurn]),
  });
}
