'use client';

import { useAuiState } from '@assistant-ui/react';
import { useEffect, useRef } from 'react';

import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { savedPushArtifacts } from '../utils/toolCallParsing.js';
import { PushArtifactResultContainer } from './PushArtifactResultContainer.js';
import { useOptionalSessionArtifactsPanel } from './SessionArtifactsPanelContext.js';

/**
 * Preview cards for successful `push_artifact` calls, after the message body like sandbox file previews.
 * The tool call itself stays a normal step inside Agent steps.
 */
export function MessagePushArtifactsContainer() {
  const parts = useAuiState(s => s.message.parts);
  const messageId = useAuiState(s => s.message.id);
  const isLast = useAuiState(s => s.message.isLast);
  const messageRunning = useAuiState(s => s.message.status?.type === 'running');
  const threadRunning = useAuiState(s => s.thread.isRunning);
  const remoteId = useAuiState(s => s.threadListItem.remoteId);
  const sessionId = remoteId == null || remoteId === '' ? null : remoteId;
  const panel = useOptionalSessionArtifactsPanel();
  const queryClient = useServerQueryClient();
  const saved = savedPushArtifacts(parts);

  // Older completed messages can mount while a later turn is running (history paging). Only this
  // message running, or the last assistant while the thread is running, counts as a live save.
  const isLiveTurn = messageRunning || (isLast && threadRunning);
  const trackedMessageId = useRef(messageId);
  const sawLive = useRef(isLiveTurn);
  // Assistant-ui keys messages by index, so history prepends can reuse this instance for another turn.
  if (trackedMessageId.current !== messageId) {
    trackedMessageId.current = messageId;
    sawLive.current = isLiveTurn;
  }
  if (isLiveTurn) sawLive.current = true;
  const savedToolCallIdsKey = saved.map(item => item.toolCallId).join('\n');
  const setOpen = panel?.setOpen;
  useEffect(() => {
    if (panel == null) return;
    const savedToolCallIds = savedToolCallIdsKey === '' ? [] : savedToolCallIdsKey.split('\n');
    // Session-level ids survive remounts (history paging, retry), so only a save this visit has not
    // seen can open Outputs; closing the panel also never reopens for the same save.
    if (panel.claimUnseenToolCallIds(savedToolCallIds).length === 0) return;
    // Retry can remount the last assistant after the save already landed; the session-level live-run
    // flag (kept by SessionArtifactsLiveRunTracker) still opens Outputs, while completed history does not.
    const lastAssistantAfterSessionLiveRun = isLast && panel.hadLiveRun();
    if (!sawLive.current && !lastAssistantAfterSessionLiveRun) return;
    if (sessionId != null) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    setOpen?.(true);
  }, [isLiveTurn, isLast, savedToolCallIdsKey, sessionId, queryClient, setOpen, panel]);

  if (saved.length === 0) return null;

  return (
    <div className="flex flex-col" data-testid="aui-message-push-artifacts">
      {saved.map(item => (
        <PushArtifactResultContainer
          key={item.toolCallId}
          toolCallId={item.toolCallId}
          artifactId={item.artifactId}
          name={item.name}
        />
      ))}
    </div>
  );
}
