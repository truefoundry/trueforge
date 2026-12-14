'use client';

import { useAui } from '@assistant-ui/react';
import { useCallback } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';

/** Prompt sent when the user asks the agent to save the artifact. */
export const SAVE_ARTIFACT_PROMPT = 'Save the artifact';

/** Sends "Save the artifact" into the current chat. */
export function useSaveArtifactPrompt(artifactId?: string): () => void {
  const aui = useAui();
  const track = useTrackAnalytics();

  return useCallback(() => {
    track(AnalyticsEvents.Artifact.SAVE_REQUESTED, artifactId === undefined ? undefined : { artifact_id: artifactId });
    aui.thread().append(SAVE_ARTIFACT_PROMPT);
  }, [artifactId, aui, track]);
}
