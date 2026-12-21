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
  // Stream updates can land the saved push in the same paint that ends the turn, so a live run is
  // remembered for this mount instead of requiring the message to still be running.
  const live = useAuiState(s => s.message.status?.type === 'running' || s.thread.isRunning);
  const sessionId = useAuiState(s => s.threadListItem.remoteId);
  const panel = useOptionalSessionArtifactsPanel();
  const queryClient = useServerQueryClient();
  const saved = savedPushArtifacts(parts);

  // History mounts never see a live run, so completed transcripts stay closed. Retry reuses this
  // assistant slot after a live run, so a new push_artifact id after rewind opens the panel again.
  const sawLive = useRef(live);
  if (live) sawLive.current = true;
  const handledIds = useRef(new Set<string>());
  const savedToolCallIdsKey = saved.map(item => item.toolCallId).join('\n');
  const setOpen = panel?.setOpen;
  useEffect(() => {
    const savedToolCallIds = savedToolCallIdsKey === '' ? [] : savedToolCallIdsKey.split('\n');
    const unseen = savedToolCallIds.filter(id => !handledIds.current.has(id));
    if (unseen.length === 0) return;
    for (const id of unseen) handledIds.current.add(id);
    if (!sawLive.current) return;
    if (sessionId != null && sessionId !== '') {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    setOpen?.(true);
  }, [live, savedToolCallIdsKey, sessionId, queryClient, setOpen]);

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
