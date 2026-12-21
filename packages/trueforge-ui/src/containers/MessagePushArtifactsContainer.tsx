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
  const openedToolCallIds = useRef(new Set<string>());
  // Assistant-ui keys messages by index, so history prepends can reuse this instance for another turn.
  if (trackedMessageId.current !== messageId) {
    trackedMessageId.current = messageId;
    sawLive.current = isLiveTurn;
    openedToolCallIds.current = new Set();
  }
  if (isLiveTurn) sawLive.current = true;
  const savedToolCallIdsKey = saved.map(item => item.toolCallId).join('\n');
  const setOpen = panel?.setOpen;
  useEffect(() => {
    panel?.resetIfSessionChanged(sessionId);
    if (isLiveTurn) panel?.markLiveRun();
    const savedToolCallIds = savedToolCallIdsKey === '' ? [] : savedToolCallIdsKey.split('\n');
    const newSavedToolCallIds = savedToolCallIds.filter(id => !openedToolCallIds.current.has(id));
    if (newSavedToolCallIds.length === 0) return;
    for (const id of newSavedToolCallIds) openedToolCallIds.current.add(id);
    // Retry can remount the last assistant after the save already landed. A live run on this session
    // visit still opens Outputs, while opening completed history never recorded a live run.
    const lastAssistantAfterSessionLiveRun = isLast && panel?.hadLiveRun() === true;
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
