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
  const running = useAuiState(s => s.message.status?.type === 'running');
  const sessionId = useAuiState(s => s.threadListItem.remoteId);
  const panel = useOptionalSessionArtifactsPanel();
  const queryClient = useServerQueryClient();
  const saved = savedPushArtifacts(parts);

  // Open only when a push is saved after this message mounted and while it streams, so history,
  // remounts, pause/resume and sessionId changes never reopen a panel the user closed.
  const savedCount = saved.length;
  const handledCount = useRef(savedCount);
  const setOpen = panel?.setOpen;
  useEffect(() => {
    if (!running || savedCount <= handledCount.current) return;
    handledCount.current = savedCount;
    if (sessionId != null && sessionId !== '') {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    setOpen?.(true);
  }, [running, savedCount, sessionId, queryClient, setOpen]);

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
