'use client';

import { useAui, useAuiState } from '@assistant-ui/react';
import { useCallback } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { useSessionReplay } from '../containers/sessionReplayContext.js';
import { useArtifactsAttachEnabled } from './useArtifactsAttachEnabled.js';
import { useActiveSessionCanManage } from './useResourcePermissions.js';

/** Prompt that asks the agent to push one sandbox file into artifacts. */
export function saveArtifactPrompt({ path }: { path: string }): string {
  return `Push the sandbox file ${path} to artifacts. Push it as a new artifact only if the file does not exist as an artifact.`;
}

/** Sends the save prompt for `path`. Hidden when this chat cannot start a new turn or Artifacts is off. */
export function useSaveArtifactPrompt({ path }: { path: string }): {
  onSave: () => void;
  saveDisabled: boolean;
  showSave: boolean;
} {
  const aui = useAui();
  const hasThread = aui.thread.source !== null;
  const track = useTrackAnalytics();
  const saveDisabled = useAuiState(s => (hasThread ? s.thread.isRunning : false));
  const isSessionReplay = useSessionReplay();
  const canManageSession = useActiveSessionCanManage();
  const { enabled: artifactsEnabled, lookupFailed } = useArtifactsAttachEnabled();
  // When named-agent lookup fails, Artifacts may still be on, so keep Save available instead of treating that as off.
  const showSave = hasThread && !isSessionReplay && canManageSession && (artifactsEnabled || lookupFailed);

  const onSave = useCallback(() => {
    if (!showSave || saveDisabled || path.length === 0) return;
    track(AnalyticsEvents.Artifact.SAVE_REQUESTED);
    aui.thread().append(saveArtifactPrompt({ path }));
  }, [aui, path, saveDisabled, showSave, track]);

  return { onSave, saveDisabled, showSave };
}
