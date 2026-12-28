'use client';

import { useAuiState } from '@assistant-ui/react';
import { useEffect, useRef } from 'react';

import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { savedPushArtifacts } from '../utils/toolCallParsing.js';
import { useOptionalSessionArtifactsPanel } from './SessionArtifactsPanelContext.js';

type TrackedMessage = { role: string; parts: Parameters<typeof savedPushArtifacts>[0] };

function savedIdsKey(message: TrackedMessage | undefined): string {
  if (message == null) return '';
  return savedPushArtifacts(message.parts)
    .map(item => item.toolCallId)
    .join('\n');
}

/** Saved push ids on the last assistant message, and on every other message, as stable keys. */
function selectSavedIdsKeys(messages: readonly TrackedMessage[]): { last: string; earlier: string } {
  let lastIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'assistant') {
      lastIndex = index;
      break;
    }
  }
  const earlier = messages
    .filter((_, index) => index !== lastIndex)
    .map(savedIdsKey)
    .filter(key => key !== '')
    .join('\n');
  return { last: savedIdsKey(messages[lastIndex]), earlier };
}

function splitKey(key: string): string[] {
  return key === '' ? [] : key.split('\n');
}

/**
 * Owns when a saved `push_artifact` opens Outputs, because it stays mounted across a retry rewind
 * that unmounts the assistant message. A new id on the last assistant opens the panel once this
 * session visit has run live; ids from history, paging or earlier turns are only recorded as seen.
 */
export function SessionArtifactsLiveRunTracker() {
  const panel = useOptionalSessionArtifactsPanel();
  const queryClient = useServerQueryClient();
  const remoteId = useAuiState(s => s.threadListItem.remoteId);
  const sessionId = remoteId == null || remoteId === '' ? null : remoteId;
  const isRunning = useAuiState(s => s.thread.isRunning);
  const lastKey = useAuiState(s => selectSavedIdsKeys(s.thread.messages).last);
  const earlierKey = useAuiState(s => selectSavedIdsKeys(s.thread.messages).earlier);

  const trackedSessionId = useRef(sessionId);
  const hadLiveRun = useRef(false);

  useEffect(() => {
    if (panel == null) return;
    // A new chat gets its remote id mid-run (null to id), which must keep the run in progress.
    if (trackedSessionId.current !== sessionId && trackedSessionId.current != null) hadLiveRun.current = false;
    trackedSessionId.current = sessionId;
    if (isRunning) hadLiveRun.current = true;

    // Seen ids live in the panel provider: leaving the thread mid-run unmounts this tracker, and
    // returning must not treat an already-shown save as new.
    const seenIds = panel.seenSavedToolCallIdsFor(sessionId);
    for (const id of splitKey(earlierKey)) seenIds.add(id);
    const newIds = splitKey(lastKey).filter(id => !seenIds.has(id));
    for (const id of newIds) seenIds.add(id);
    if (newIds.length === 0 || !hadLiveRun.current) return;

    if (sessionId != null) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    panel.setOpen(true);
  }, [sessionId, isRunning, lastKey, earlierKey, queryClient, panel]);

  return null;
}
