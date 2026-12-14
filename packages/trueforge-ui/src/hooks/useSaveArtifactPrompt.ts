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

/** Match push_artifact, which normalizes `.` segments before it checks the path and entry point. */
function normalizePosixPath(path: string): string {
  const absolute = path.startsWith('/');
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part.length === 0 || part === '.') continue;
    if (part === '..') {
      const previous = parts[parts.length - 1];
      if (previous != null && previous !== '..') parts.pop();
      else if (!absolute) parts.push('..');
      continue;
    }
    parts.push(part);
  }
  const joined = parts.join('/');
  if (absolute) return `/${joined}`;
  return joined.length === 0 ? '.' : joined;
}

/** Classify the original push from its path and entry point, without the artifact's later metadata. */
export function saveArtifactKind({ path, entryPoint }: { path: string; entryPoint?: string }): {
  isDir: boolean;
  entryPoint?: string;
} {
  const directoryPath = path.endsWith('/');
  const normalizedEntry =
    entryPoint != null && entryPoint.length > 0 ? pathWithoutTrailingSlash(normalizePosixPath(entryPoint)) : undefined;
  if (normalizedEntry != null && normalizedEntry.length > 0) {
    const normalizedPath = pathWithoutTrailingSlash(normalizePosixPath(path));
    // A file push names that file. A nested entry, or a different file name, belongs to a directory.
    const namesThisFile = pathBaseName(normalizedPath) === normalizedEntry && !normalizedEntry.includes('/');
    if (directoryPath || !namesThisFile) return { isDir: true, entryPoint: normalizedEntry };
    return { isDir: false };
  }
  // A trailing slash is the path itself saying it is a directory. An extensionless name is still a file.
  if (directoryPath) return { isDir: true };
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
