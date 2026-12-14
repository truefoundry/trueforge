'use client';

import { useAui, useAuiState } from '@assistant-ui/react';
import { useCallback } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { useSessionReplay } from '../containers/sessionReplayContext.js';
import { useActiveSessionCanManage } from './useResourcePermissions.js';

function pathWithoutTrailingSlash(path: string): string {
  return path.endsWith('/') ? path.slice(0, -1) : path;
}

function pathBaseName(path: string): string {
  const trimmed = pathWithoutTrailingSlash(path);
  const slash = trimmed.lastIndexOf('/');
  return slash === -1 ? trimmed : trimmed.slice(slash + 1);
}

/** When the original push named an entry file, the path is a directory unless it is that file itself. */
export function saveArtifactKind({ path, entryPoint }: { path: string; entryPoint?: string }): {
  isDir: boolean;
  entryPoint?: string;
} {
  if (entryPoint != null && entryPoint.length > 0) {
    const trimmed = pathWithoutTrailingSlash(path);
    if (trimmed === entryPoint || trimmed.endsWith(`/${entryPoint}`)) return { isDir: false };
    return { isDir: true, entryPoint };
  }
  // A one-file folder is stored as a file, and its sandbox path is the folder, which usually has no extension.
  if (path.endsWith('/') || !pathBaseName(path).includes('.')) return { isDir: true };
  return { isDir: false };
}

/** Prompt that asks the agent to save one sandbox path as a new artifact. */
export function saveArtifactPrompt({
  path,
  entryPoint,
  isDir = false,
}: {
  path: string;
  entryPoint?: string;
  isDir?: boolean;
}): string {
  if (!isDir) return `Push the sandbox file ${path} to artifacts as a new artifact`;
  if (entryPoint != null && entryPoint.length > 0) {
    return `Push the sandbox directory ${path} to artifacts as a new artifact with entry point ${entryPoint}`;
  }
  return `Push the sandbox directory ${path} to artifacts as a new artifact`;
}

/** Sends the save prompt for `path`. Hidden when this chat cannot start a new turn. */
export function useSaveArtifactPrompt({
  path,
  artifactId,
  entryPoint,
  isDir = false,
}: {
  path: string;
  artifactId?: string;
  entryPoint?: string;
  isDir?: boolean;
}): {
  onSave: () => void;
  saveDisabled: boolean;
  showSave: boolean;
} {
  const aui = useAui();
  const track = useTrackAnalytics();
  const saveDisabled = useAuiState(s => s.thread.isRunning);
  const isSessionReplay = useSessionReplay();
  const canManageSession = useActiveSessionCanManage();
  const showSave = !isSessionReplay && canManageSession;

  const onSave = useCallback(() => {
    if (!showSave || saveDisabled || path.length === 0) return;
    track(AnalyticsEvents.Artifact.SAVE_REQUESTED, artifactId === undefined ? undefined : { artifact_id: artifactId });
    aui.thread().append(saveArtifactPrompt({ path, entryPoint, isDir }));
  }, [artifactId, aui, entryPoint, isDir, path, saveDisabled, showSave, track]);

  return { onSave, saveDisabled, showSave };
}
