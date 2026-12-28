'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { artifactPreviewTarget } from '../atoms/artifacts/artifactDisplay.js';
import { PushArtifactStatus } from '../atoms/artifacts/PushArtifactResult.js';
import type { FilePreviewView } from '../atoms/FilePreviewPanel.js';
import { useOptionalFilePreview, type SandboxFilePreviewTarget } from '../filePreview/FilePreviewContext.js';
import { fileTypeLabel } from '../filePreview/readFilePreview.js';
import { useLoadedFilePreview } from '../filePreview/useLoadedFilePreview.js';
import { useArtifactAllows } from '../hooks/useArtifactAllows.js';
import { useOptionalArtifactServer } from '../server/ServerContext.js';
import type { Artifact } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { getErrorMessage } from '../utils/getErrorMessage.js';
import { triggerBrowserDownload } from '../utils/triggerBrowserDownload.js';
import { usePushArtifactSandboxCoverage } from './PushArtifactSandboxCoverage.js';
import { useToasterOptional } from './ToasterContainer.js';

/** Only paint an inline card after the entry file loads (or is known to have no preview); until then the card shows a spinner. */
function isLoadedPreviewView(view: FilePreviewView): boolean {
  return (
    view.status === 'unavailable' ||
    view.status === 'error' ||
    view.status === 'html' ||
    view.status === 'svg' ||
    view.status === 'text' ||
    view.status === 'markdown' ||
    view.status === 'table' ||
    view.status === 'json' ||
    view.status === 'notebook' ||
    view.status === 'mermaid' ||
    view.status === 'document' ||
    view.status === 'media'
  );
}

export type PushArtifactResultContainerProps = {
  toolCallId: string;
  artifactId: string;
  name: string;
};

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
  const { allows: artifactAllows } = useArtifactAllows(artifact);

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

  // Files and folders both thumbnail when the entry file loads (`artifactPreviewTarget.load` reads it).
  const mayPreview = artifact != null && artifact.filesMetadata.entryPoint.length > 0;

  const loaded = useLoadedFilePreview(mayPreview ? target : null, 0);
  const previewView = mayPreview && isLoadedPreviewView(loaded.view) ? loaded.view : undefined;

  const handleOpen = useCallback(() => {
    if (preview == null || target == null || artifact == null) return;
    track(AnalyticsEvents.Artifact.CHAT_PREVIEW_OPENED, { artifact_id: artifact.id });
    preview.open(target);
  }, [preview, target, artifact, track]);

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
  // Same rules as ArtifactsTable: no folder download until there is an archive route, and reading needs READ.
  const canDownload = !artifact.filesMetadata.isDir && artifactAllows('READ');

  // A single file with no preview has nothing in the panel beyond Download; a folder still needs it for its file list.
  const staticFile =
    !artifact.filesMetadata.isDir && (loaded.view.status === 'unavailable' || loaded.view.status === 'error');
  const typeLabel = fileTypeLabel({ name: artifact.name, path: artifact.filesMetadata.entryPoint });

  return (
    <PushArtifactResult
      name={artifact.name}
      status={PushArtifactStatus.Ready}
      enlarged={enlarged}
      {...(staticFile ? {} : { onOpen: handleOpen })}
      downloadBusy={downloadBusy}
      {...(canDownload ? { onDownload: handleDownload } : {})}
      {...(previewView != null ? { previewView } : {})}
      {...(typeLabel === undefined ? {} : { typeLabel })}
    />
  );
}
