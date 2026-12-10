'use client';

import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { artifactPreviewKey, artifactPreviewTarget } from '../atoms/artifacts/artifactDisplay.js';
import {
  FilePreviewProvider,
  useFilePreview,
  type SandboxFilePreviewTarget,
} from '../filePreview/FilePreviewContext.js';
import { openFolderFilePath } from '../filePreview/folderFileTarget.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { useOptionalArtifactServer } from '../server/ServerContext.js';
import type { Artifact } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { FilePreviewFolderBrowserContainer } from './FilePreviewFolderBrowserContainer.js';
import { FilePreviewHost } from './FilePreviewHost.js';
import { SESSION_ARTIFACTS_RUN_POLL_MS } from './SessionArtifactsContainer.js';

export type SessionArtifactsDrawerContainerProps = {
  sessionId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When true, poll the list while open — same gap as the chat card (no stream artifact event). */
  sessionRunning?: boolean;
};

/** The open file's row is selected; a file inside a folder is selected in the tree, so its folder row stays plain. */
function selectedArtifactKey({
  target,
  artifacts,
}: {
  target: SandboxFilePreviewTarget | null;
  artifacts: Artifact[];
}): string | undefined {
  const insideFolder = artifacts.some(
    artifact => openFolderFilePath({ target, folderTurnId: artifactPreviewKey(artifact) }) !== null,
  );
  return insideFolder ? undefined : target?.turnId;
}

function SessionArtifactsDrawerBody({
  sessionId,
  open,
  onOpenChange,
  sessionRunning = false,
}: SessionArtifactsDrawerContainerProps) {
  const SessionArtifactsDrawer = useSlot('SessionArtifactsDrawer');
  const artifactServer = useOptionalArtifactServer();
  const queryClient = useServerQueryClient();
  const track = useTrackAnalytics();
  const preview = useFilePreview();
  const { open: openFilePreview, close: closePreview, target } = preview;
  const previousOpen = useRef(open);
  const wasRunning = useRef(sessionRunning);
  const hasAutoSelectedRef = useRef(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [fullPagePortalTarget, setFullPagePortalTarget] = useState<HTMLElement | null>(null);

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
      refetchInterval: open && sessionRunning ? SESSION_ARTIFACTS_RUN_POLL_MS : false,
    },
    queryClient,
  );

  const artifacts = useMemo(() => listQuery.data ?? [], [listQuery.data]);
  const loading = listQuery.isPending;

  // Listing is not fetched while closed, so opening marks it stale and the reopened query refetches.
  useEffect(() => {
    if (open && !previousOpen.current) {
      track(AnalyticsEvents.Artifact.SESSIONS_DRAWER_OPENED, { session_id: sessionId });
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    previousOpen.current = open;
  }, [open, queryClient, sessionId, track]);

  // A turn can create artifacts, so refresh once when the run ends rather than waiting for the next open.
  useEffect(() => {
    if (wasRunning.current && !sessionRunning && open) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    wasRunning.current = sessionRunning;
  }, [sessionRunning, open, queryClient, sessionId]);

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

  // When the drawer opens onto a loaded list with nothing selected, preview the first artifact once.
  useEffect(() => {
    if (!open || loading || artifactServer == null || target != null || hasAutoSelectedRef.current) return;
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
  }, [open, loading, artifacts, target, artifactServer, openFilePreview, track]);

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

  const previewPane =
    target == null ? (
      <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-text-secondary">
        Select an artifact to preview
      </div>
    ) : (
      <FilePreviewHost fillContainer fullPagePortalTarget={fullPagePortalTarget} />
    );

  return (
    <>
      <span ref={anchorRef} className="hidden" aria-hidden />
      <SessionArtifactsDrawer
        open={open}
        onOpenChange={onOpenChange}
        sessionId={sessionId}
        artifacts={artifacts}
        loading={loading}
        selectedKey={selectedArtifactKey({ target, artifacts })}
        onOpenArtifact={artifact => openArtifact(artifact)}
        onShowMore={() => track(AnalyticsEvents.Artifact.SESSIONS_DRAWER_SHOW_MORE)}
        renderFolderFiles={renderFolderFiles}
        onToggleFolder={artifact =>
          track(AnalyticsEvents.Artifact.SESSIONS_DRAWER_FOLDER_TOGGLED, { artifact_id: artifact.id })
        }
        preview={previewPane}
      />
    </>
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
