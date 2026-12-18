'use client';

import { skipToken, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import {
  artifactPreviewKey,
  artifactPreviewTarget,
  folderIdsWithOpenFile,
  selectedArtifactKey,
} from '../atoms/artifacts/artifactDisplay.js';
import type { SandboxArtifact } from '../atoms/SandboxArtifactDownload.js';
import { FilePreviewProvider, useFilePreview } from '../filePreview/FilePreviewContext.js';
import { openFolderFilePath } from '../filePreview/folderFileTarget.js';
import { ActiveSessionPermissionsProvider, useResourcePermissions } from '../hooks/useResourcePermissions.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { useOptionalArtifactServer, useServer } from '../server/ServerContext.js';
import type { Artifact, SessionEventItem } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { sessionOutputFilesFromEvents } from '../utils/sessionSandboxOutputs.js';
import { FilePreviewFolderBrowserContainer } from './FilePreviewFolderBrowserContainer.js';
import { FilePreviewHost } from './FilePreviewHost.js';

export type SessionArtifactsDrawerContainerProps = {
  sessionId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Session timeline events; used to list sandbox Outputs in the drawer. */
  events?: readonly SessionEventItem[];
  /**
   * False until the current session timeline request has data (not retained/stale
   * events while `updatedAt` refetch is in flight). Auto-preview waits so a late
   * Outputs list can win over the first saved artifact. Defaults to true for callers
   * that already have a final events list (or none).
   */
  eventsReady?: boolean;
};

function SessionArtifactsDrawerBody({
  sessionId,
  open,
  onOpenChange,
  events = [],
  eventsReady = true,
}: SessionArtifactsDrawerContainerProps) {
  const SessionArtifactsDrawer = useSlot('SessionArtifactsDrawer');
  const artifactServer = useOptionalArtifactServer();
  const server = useServer();
  const queryClient = useServerQueryClient();
  const track = useTrackAnalytics();
  const preview = useFilePreview();
  const { open: openFilePreview, close: closePreview, target } = preview;
  const previousOpen = useRef(open);
  const hasAutoSelectedRef = useRef(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [fullPagePortalTarget, setFullPagePortalTarget] = useState<HTMLElement | null>(null);
  const sessionPermissionIds = useMemo(() => [sessionId], [sessionId]);
  const { allows } = useResourcePermissions({ resourceType: 'session', resourceIds: sessionPermissionIds });
  const canManageSession = allows(sessionId, 'MANAGE');
  const downloadSandboxFile = server.downloadSandboxFile;
  const canPreviewOutputs = downloadSandboxFile != null;

  // Resolve the layout main pane next to the sidebar so full-page expand covers the page up to the sidebar menu.
  useLayoutEffect(() => {
    if (!open) return;
    const mainPane = anchorRef.current?.closest('[data-slot="aui_main-pane"]');
    setFullPagePortalTarget(mainPane instanceof HTMLElement ? mainPane : null);
  }, [open]);

  const listQuery = useQuery(
    {
      queryKey: queryKeys.artifacts.session(sessionId),
      queryFn: artifactServer == null ? skipToken : () => artifactServer.listSessionArtifacts({ sessionId }),
      enabled: open && artifactServer != null,
    },
    queryClient,
  );

  const artifacts = useMemo(() => listQuery.data ?? [], [listQuery.data]);
  const outputFiles = useMemo(() => sessionOutputFilesFromEvents(events), [events]);
  const foldersWithOpenFile = useMemo(() => folderIdsWithOpenFile({ target, artifacts }), [target, artifacts]);
  const loading = listQuery.isPending;

  // Listing is not fetched while closed, so opening marks it stale and the reopened query refetches.
  useEffect(() => {
    if (open && !previousOpen.current) {
      track(AnalyticsEvents.Artifact.SESSIONS_DRAWER_OPENED, { session_id: sessionId });
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    previousOpen.current = open;
  }, [open, queryClient, sessionId, track]);

  // Preview state is owned by this drawer; drop it when the drawer closes or the session changes.
  useEffect(() => {
    if (!open) {
      hasAutoSelectedRef.current = false;
      closePreview();
    }
  }, [open, closePreview]);

  useEffect(() => {
    hasAutoSelectedRef.current = false;
    closePreview();
  }, [sessionId, closePreview]);

  const openArtifact = (artifact: Artifact, filePath?: string) => {
    if (artifactServer == null) return;
    const { isDir, entryPoint } = artifact.filesMetadata;
    const openPath = filePath ?? (isDir ? entryPoint : undefined);
    track(AnalyticsEvents.Artifact.SESSIONS_DRAWER_PREVIEW_OPENED, { artifact_id: artifact.id });
    openFilePreview(
      artifactPreviewTarget({
        artifact,
        artifactServer,
        ...(openPath === undefined ? {} : { filePath: openPath }),
      }),
    );
  };

  const openOutput = useCallback(
    (file: SandboxArtifact) => {
      if (downloadSandboxFile == null) return;
      const turnId: unknown = Reflect.get(file, 'turnId');
      if (typeof turnId !== 'string' || turnId.length === 0) return;
      track(AnalyticsEvents.Artifact.SESSIONS_DRAWER_OUTPUT_PREVIEW_OPENED, { turn_id: turnId });
      openFilePreview({
        name: file.name,
        path: file.path,
        turnId,
        load: () => downloadSandboxFile({ sessionId, turnId, path: file.path }),
      });
    },
    [downloadSandboxFile, openFilePreview, sessionId, track],
  );

  // Prefer the first Output when present. Wait for the current timeline (eventsReady) so
  // retained/stale events during an `updatedAt` refetch cannot lock auto-preview early.
  useEffect(() => {
    if (!open || target != null || hasAutoSelectedRef.current || !eventsReady) return;

    const firstOutput = canPreviewOutputs ? outputFiles[0] : undefined;
    if (firstOutput != null) {
      hasAutoSelectedRef.current = true;
      openOutput(firstOutput);
      return;
    }

    if (loading || artifactServer == null) return;
    const first = artifacts[0];
    if (first == null) return;
    hasAutoSelectedRef.current = true;
    const { isDir, entryPoint } = first.filesMetadata;
    const openPath = isDir ? entryPoint : undefined;
    track(AnalyticsEvents.Artifact.SESSIONS_DRAWER_PREVIEW_OPENED, { artifact_id: first.id });
    openFilePreview(
      artifactPreviewTarget({
        artifact: first,
        artifactServer,
        ...(openPath === undefined ? {} : { filePath: openPath }),
      }),
    );
  }, [
    open,
    loading,
    eventsReady,
    artifacts,
    outputFiles,
    target,
    artifactServer,
    canPreviewOutputs,
    openFilePreview,
    openOutput,
    track,
  ]);

  const renderFolderFiles = (artifact: Artifact) => {
    if (artifactServer == null) return null;
    const { folder } = artifactPreviewTarget({ artifact, artifactServer });
    if (folder == null) return null;
    return (
      <FilePreviewFolderBrowserContainer
        key={folder.cacheKey}
        folder={folder}
        selectedPath={openFolderFilePath({ target, folderTurnId: artifactPreviewKey(artifact) })}
        onSelect={path => openArtifact(artifact, path)}
      />
    );
  };

  const selectedOutputPath =
    target != null && outputFiles.some(file => file.path === target.path && file.turnId === target.turnId)
      ? target.path
      : undefined;

  const previewPane =
    target == null ? (
      <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-text-secondary">
        Select an artifact to preview
      </div>
    ) : (
      <FilePreviewHost fillContainer fullPagePortalTarget={fullPagePortalTarget} />
    );

  return (
    <ActiveSessionPermissionsProvider sessionId={sessionId}>
      <span ref={anchorRef} className="hidden" aria-hidden />
      <SessionArtifactsDrawer
        open={open}
        onOpenChange={onOpenChange}
        sessionId={sessionId}
        artifacts={artifacts}
        loading={loading}
        selectedKey={selectedArtifactKey({ target, artifacts })}
        foldersWithOpenFile={foldersWithOpenFile}
        shareEnabled={canManageSession}
        onOpenArtifact={artifact => openArtifact(artifact)}
        renderFolderFiles={renderFolderFiles}
        onToggleFolder={artifact =>
          track(AnalyticsEvents.Artifact.SESSIONS_DRAWER_FOLDER_TOGGLED, { artifact_id: artifact.id })
        }
        outputFiles={outputFiles}
        {...(selectedOutputPath === undefined ? {} : { selectedOutputPath })}
        {...(canPreviewOutputs ? { onOpenOutput: openOutput } : {})}
        preview={previewPane}
      />
    </ActiveSessionPermissionsProvider>
  );
}

/** Sessions-page artifacts drawer: lists session artifacts and previews the selected one. */
export function SessionArtifactsDrawerContainer(props: SessionArtifactsDrawerContainerProps) {
  return (
    <FilePreviewProvider>
      <SessionArtifactsDrawerBody {...props} />
    </FilePreviewProvider>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    SessionArtifactsDrawerContainer: typeof SessionArtifactsDrawerContainer;
  }
}
