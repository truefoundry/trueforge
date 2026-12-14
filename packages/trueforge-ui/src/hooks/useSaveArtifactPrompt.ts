'use client';

import { useAui, useAuiState } from '@assistant-ui/react';
import { useCallback } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';

/** Prompt that asks the agent to save one sandbox path as a new artifact. */
export function saveArtifactPrompt(path: string): string {
  return `Push the sandbox file ${path} to artifacts as a new artifact`;
}

/** Sends the save prompt for `path`. Disabled until the current response has finished. */
export function useSaveArtifactPrompt({ path, artifactId }: { path: string; artifactId?: string }): {
  onSave: () => void;
  saveDisabled: boolean;
} {
  const aui = useAui();
  const track = useTrackAnalytics();
  const saveDisabled = useAuiState(s => s.thread.isRunning);

  const onSave = useCallback(() => {
    if (saveDisabled || path.length === 0) return;
    track(AnalyticsEvents.Artifact.SAVE_REQUESTED, artifactId === undefined ? undefined : { artifact_id: artifactId });
    aui.thread().append(saveArtifactPrompt(path));
  }, [artifactId, aui, path, saveDisabled, track]);

  return { onSave, saveDisabled };
}
