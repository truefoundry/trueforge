'use client';

import { useAuiState } from '@assistant-ui/react';
import { useLayoutEffect, useRef } from 'react';

import { useOptionalSessionArtifactsPanel } from './SessionArtifactsPanelContext.js';

/**
 * Retry rewinds the last assistant away, so this stays mounted to remember that the current
 * session visit already started a live run. The last assistant can then reopen Outputs even
 * when its first paint is a completed save.
 */
export function SessionArtifactsLiveRunTracker() {
  const panel = useOptionalSessionArtifactsPanel();
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const remoteId = useAuiState(s => s.threadListItem.remoteId);
  const sessionId = remoteId == null || remoteId === '' ? null : remoteId;
  const isRunning = useAuiState(s => s.thread.isRunning);

  useLayoutEffect(() => {
    panelRef.current?.resetIfSessionChanged(sessionId);
    if (isRunning) panelRef.current?.markLiveRun();
  }, [sessionId, isRunning]);

  useLayoutEffect(() => {
    // Leaving the thread (Settings, Sessions) should not keep Outputs armed for the next history mount.
    return () => {
      panelRef.current?.clearLiveRun();
    };
  }, []);

  return null;
}
