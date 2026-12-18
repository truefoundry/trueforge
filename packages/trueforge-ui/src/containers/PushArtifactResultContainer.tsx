'use client';

import { useAuiState } from '@assistant-ui/react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { artifactPreviewTarget } from '../atoms/artifacts/artifactDisplay.js';
import { PushArtifactStatus } from '../atoms/artifacts/PushArtifactResult.js';
import { useOptionalFilePreview, type SandboxFilePreviewTarget } from '../filePreview/FilePreviewContext.js';
import { inlinePreviewKind } from '../filePreview/readFilePreview.js';
import { useLoadedFilePreview } from '../filePreview/useLoadedFilePreview.js';
import { saveArtifactKind, useSaveArtifactPrompt } from '../hooks/useSaveArtifactPrompt.js';
import { useOptionalArtifactServer } from '../server/ServerContext.js';
import type { Artifact } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { getErrorMessage } from '../utils/getErrorMessage.js';
import { triggerBrowserDownload } from '../utils/triggerBrowserDownload.js';
import { usePushArtifactSandboxCoverage } from './PushArtifactSandboxCoverage.js';
import { useToasterOptional } from './ToasterContainer.js';

export type PushArtifactResultContainerProps = {
  toolCallId: string;
  artifactId: string;
  name: string;
};

function stringField(value: unknown, key: string): string | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value) || !(key in value)) return undefined;
  const field = Reflect.get(value, key);
  return typeof field === 'string' && field.length > 0 ? field : undefined;
}

function pathFromUnknown(value: unknown): string | undefined {
  return stringField(value, 'path');
}

function entryPointFromUnknown(value: unknown): string | undefined {
  return stringField(value, 'entry_point');
}

function pushArtifactArgs(
  parts: readonly { type: string; toolCallId?: string; args?: unknown; argsText?: string }[],
  toolCallId: string,
): unknown {
  const part = parts.find(item => item.type === 'tool-call' && item.toolCallId === toolCallId);
  if (part == null) return undefined;
  if (pathFromUnknown(part.args) != null) return part.args;
  if (part.argsText == null || part.argsText.length === 0) return part.args;
  try {
    return JSON.parse(part.argsText);
  } catch {
    return part.args;
  }
}

/** Sandbox path the push_artifact call uploaded, used in the save prompt. */
function pushArtifactSandboxPath(
  parts: readonly { type: string; toolCallId?: string; args?: unknown; argsText?: string }[],
  toolCallId: string,
): string | undefined {
  return pathFromUnknown(pushArtifactArgs(parts, toolCallId));
}

function pushArtifactEntryPoint(
  parts: readonly { type: string; toolCallId?: string; args?: unknown; argsText?: string }[],
  toolCallId: string,
): string | undefined {
  return entryPointFromUnknown(pushArtifactArgs(parts, toolCallId));
}

export function PushArtifactResultContainer({ toolCallId, artifactId, name }: PushArtifactResultContainerProps) {
  const PushArtifactResult = useSlot('PushArtifactResult');
  const artifactServer = useOptionalArtifactServer();
  const preview = useOptionalFilePreview();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const reportCoverage = usePushArtifactSandboxCoverage()?.report;

  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [downloadBusy, setDownloadBusy] = useState(false);

  // When ArtifactServer is missing or getArtifact failed, report unavailable so the
  // message can keep its sandbox_artifacts fence instead of hiding it behind a dead chip.
  const status =
    artifactServer == null || fetchError != null
      ? PushArtifactStatus.Unavailable
      : artifact == null
        ? PushArtifactStatus.Loading
        : PushArtifactStatus.Ready;

  useEffect(() => {
    reportCoverage?.(toolCallId, status);
  }, [reportCoverage, toolCallId, status]);

  // Clear this toolCallId on unmount so a remounted/replaced chip cannot leave a stale ready entry.
  useEffect(() => {
    return () => {
      reportCoverage?.(toolCallId, null);
    };
  }, [reportCoverage, toolCallId]);

  useEffect(() => {
    if (artifactServer == null) return;
    let cancelled = false;
    setFetchError(null);
    void artifactServer.getArtifact({ id: artifactId }).then(
      next => {
        if (!cancelled) setArtifact(next);
      },
      (caught: unknown) => {
        if (!cancelled) setFetchError(getErrorMessage(caught, 'Artifact preview is unavailable'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [artifactServer, artifactId]);

  const target = useMemo((): SandboxFilePreviewTarget | null => {
    if (artifact == null || artifactServer == null) return null;
    return artifactPreviewTarget({ artifact, artifactServer });
  }, [artifact, artifactServer]);

  // Only image/html/pdf entry points get an inline thumbnail; everything else stays a chip.
  const previewable =
    artifact != null && inlinePreviewKind({ name: artifact.name, path: artifact.filesMetadata.entryPoint }) != null;

  // Skip the blob load when not previewable so chip-only artifacts do not fetch for a card we never show.
  const loaded = useLoadedFilePreview(previewable ? target : null, 0);

  const handleOpen = useCallback(() => {
    if (preview == null || target == null || artifact == null) return;
    track(AnalyticsEvents.Artifact.CHAT_PREVIEW_OPENED, { artifact_id: artifact.id });
    preview.open(target);
  }, [preview, target, artifact, track]);

  const sandboxPath = useAuiState(s => pushArtifactSandboxPath(s.message.parts, toolCallId));
  const argsEntryPoint = useAuiState(s => pushArtifactEntryPoint(s.message.parts, toolCallId));
  // Kind and entry point come from this push, because getArtifact returns the latest version.
  const saveKind = saveArtifactKind({
    path: sandboxPath ?? '',
    ...(argsEntryPoint === undefined ? {} : { entryPoint: argsEntryPoint }),
  });
  const save = useSaveArtifactPrompt({
    path: sandboxPath ?? '',
    artifactId,
    isDir: saveKind.isDir,
    ...(saveKind.entryPoint === undefined ? {} : { entryPoint: saveKind.entryPoint }),
  });

  const handleDownload = useCallback(() => {
    // Folders have no archive download; the API only serves one file at a time.
    if (artifactServer == null || artifact == null || artifact.filesMetadata.isDir || downloadBusy) return;
    setDownloadBusy(true);
    void artifactServer
      .readArtifactFile({ id: artifact.id })
      .then(blob => {
        triggerBrowserDownload(blob, artifact.name);
        track(AnalyticsEvents.Artifact.DOWNLOADED, { artifact_id: artifact.id });
      })
      .catch((error: unknown) => {
        if (toaster != null) {
          toaster.showError(error);
        } else {
          console.error('Failed to download artifact', error);
        }
      })
      .finally(() => {
        setDownloadBusy(false);
      });
  }, [artifactServer, artifact, downloadBusy, toaster, track]);

  if (artifactServer == null) {
    return <PushArtifactResult name={name} status={PushArtifactStatus.Unavailable} />;
  }

  if (fetchError != null) {
    return <PushArtifactResult name={name} status={PushArtifactStatus.Unavailable} unavailableReason={fetchError} />;
  }

  if (artifact == null || target == null) {
    return <PushArtifactResult name={name} status={PushArtifactStatus.Loading} />;
  }

  const enlarged = preview?.target?.turnId === target.turnId && preview.target.path === target.path;
  // Same rule as ArtifactsTable: no folder download until there is an archive route.
  const canDownload = !artifact.filesMetadata.isDir;

  return (
    <PushArtifactResult
      name={artifact.name}
      status={PushArtifactStatus.Ready}
      enlarged={enlarged}
      onOpen={handleOpen}
      downloadBusy={downloadBusy}
      {...(previewable && sandboxPath != null && save.showSave
        ? { onSave: save.onSave, saveDisabled: save.saveDisabled }
        : {})}
      {...(canDownload ? { onDownload: handleDownload } : {})}
      {...(previewable ? { previewView: loaded.view } : {})}
    />
  );
}
