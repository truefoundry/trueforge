'use client';

import { skipToken, useQuery } from '@tanstack/react-query';
import { tryGetTrueForgeExtras } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { useAui, useAuiState } from '../assistant-ui.js';
import {
  artifactPreviewKey,
  artifactPreviewTarget,
  folderIdsWithOpenFile,
  selectedArtifactKey,
} from '../atoms/artifacts/artifactDisplay.js';
import { cn } from '../atoms/lib/cn.js';
import { useCompactLayout } from '../atoms/lib/CompactLayoutContext.js';
import { useFilePreview } from '../filePreview/FilePreviewContext.js';
import { openFolderFilePath } from '../filePreview/folderFileTarget.js';
import { ArtifactPermissionsProvider } from '../hooks/useArtifactAllows.js';
import { useActiveSessionCanManage } from '../hooks/useResourcePermissions.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { isArtifactsChromeEnabled } from '../server/serverChrome.js';
import { useOptionalArtifactServer, useServerCapabilities } from '../server/ServerContext.js';
import type { Artifact } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { sessionOutputFilesFromMessages, type SessionOutputFile } from '../utils/sessionSandboxOutputs.js';
import { FilePreviewFolderBrowserContainer } from './FilePreviewFolderBrowserContainer.js';
import { useOptionalSessionArtifactsPanel } from './SessionArtifactsPanelContext.js';

/** The backend writes artifacts mid-run and the stream has no artifact event, so the list is polled while a run is active. */
export const SESSION_ARTIFACTS_RUN_POLL_MS = 5000;

/** Width collapse/expand when the header toggle opens or closes the column. */
export const SESSION_ARTIFACTS_TRANSITION_CLASS = 'duration-200 ease-out motion-reduce:transition-none';

function useStoredSessionId(): string | null {
  const sessionId = useAuiState(state => state.threadListItem.remoteId);
  return sessionId == null || sessionId === '' ? null : sessionId;
}

/** Gates the card and its toggle. This happens when capabilities have artifacts disabled, in compact layouts (dock, widget) with no room beside the chat, and before the first message creates a session. */
export function useSessionArtifactsSupported(): boolean {
  const artifactServer = useOptionalArtifactServer();
  const capabilities = useServerCapabilities();
  const sessionId = useStoredSessionId();
  const compact = useCompactLayout();
  return isArtifactsChromeEnabled({ artifacts: artifactServer, capabilities }) && sessionId != null && !compact;
}

/** Lists only while the card is open: a closed card neither fetches nor polls, and reopening refetches. */
function useSessionArtifactsQuery() {
  const artifactServer = useOptionalArtifactServer();
  const sessionId = useStoredSessionId();
  const isRunning = useAuiState(state => state.thread.isRunning);
  const panel = useOptionalSessionArtifactsPanel();
  const open = panel?.open ?? true;
  const supported = useSessionArtifactsSupported();
  const queryClient = useServerQueryClient();
  const query = useQuery(
    {
      queryKey: queryKeys.artifacts.session(sessionId ?? ''),
      queryFn:
        artifactServer == null || sessionId == null
          ? skipToken
          : () => artifactServer.listSessionArtifacts({ sessionId }),
      enabled: open && supported,
      refetchInterval: open && isRunning ? SESSION_ARTIFACTS_RUN_POLL_MS : false,
    },
    queryClient,
  );
  return { artifactServer, sessionId, artifacts: query.data, loading: query.isPending };
}

/** True when the card column is on screen, so the composer leaves room for it. */
export function useSessionArtifactsVisible(): boolean {
  const supported = useSessionArtifactsSupported();
  const panel = useOptionalSessionArtifactsPanel();
  return supported && (panel?.open ?? true);
}

/** Card listing the artifacts the active session produced; the column collapses when the header toggle closes it. */
export function SessionArtifactsContainer() {
  const SessionArtifactsCard = useSlot('SessionArtifactsCard');
  const queryClient = useServerQueryClient();
  const track = useTrackAnalytics();
  const aui = useAui();
  const preview = useFilePreview();
  const panel = useOptionalSessionArtifactsPanel();
  const { open: openFilePreview } = preview;
  const isRunning = useAuiState(state => state.thread.isRunning);
  const messages = useAuiState(state => state.thread.messages);
  const supported = useSessionArtifactsSupported();
  const canManageSession = useActiveSessionCanManage();
  const { artifactServer, sessionId, artifacts, loading } = useSessionArtifactsQuery();
  const canPreviewOutputs = tryGetTrueForgeExtras(aui) != null;

  // Output mirrors the loaded chat window only. Older turns stay out until history
  // pages in (scroll-up); Saved artifacts still cover the whole session via the API.
  const outputFiles = useMemo(() => sessionOutputFilesFromMessages(messages), [messages]);

  // A turn can create artifacts, so the list is refreshed when the run ends rather than on every stream tick.
  const wasRunning = useRef(isRunning);
  useEffect(() => {
    if (wasRunning.current && !isRunning && sessionId != null) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    wasRunning.current = isRunning;
  }, [isRunning, queryClient, sessionId]);

  const foldersWithOpenFile = useMemo(
    () => folderIdsWithOpenFile({ target: preview.target, artifacts: artifacts ?? [] }),
    [preview.target, artifacts],
  );

  const openOutput = useCallback(
    (file: SessionOutputFile) => {
      const extras = tryGetTrueForgeExtras(aui);
      if (extras == null) return;
      track(AnalyticsEvents.Artifact.SESSION_CARD_OUTPUT_PREVIEW_OPENED, { turn_id: file.turnId });
      openFilePreview({
        name: file.name,
        path: file.path,
        turnId: file.turnId,
        load: () => extras.downloadSandboxFile({ turnId: file.turnId, path: file.path }),
      });
    },
    [aui, openFilePreview, track],
  );

  if (!supported || artifactServer == null || sessionId == null) return null;

  const open = panel?.open !== false;
  // The folder's files are listed in the card itself, so a folder opens straight on its entry file.
  const openArtifact = (artifact: Artifact, filePath?: string) => {
    const { isDir, entryPoint } = artifact.filesMetadata;
    const openPath = filePath ?? (isDir ? entryPoint : undefined);
    track(AnalyticsEvents.Artifact.SESSION_CARD_PREVIEW_OPENED, { artifact_id: artifact.id });
    openFilePreview(
      artifactPreviewTarget({ artifact, artifactServer, ...(openPath === undefined ? {} : { filePath: openPath }) }),
    );
  };

  const renderFolderFiles = (artifact: Artifact) => {
    const { folder } = artifactPreviewTarget({ artifact, artifactServer });
    if (folder == null) return null;
    return (
      // The poll brings a new version while the card stays mounted, so the tree restarts with it instead of
      // keeping expanded subfolders listed from the version before.
      <FilePreviewFolderBrowserContainer
        key={folder.cacheKey}
        folder={folder}
        selectedPath={openFolderFilePath({ target: preview.target, folderTurnId: artifactPreviewKey(artifact) })}
        onSelect={path => openArtifact(artifact, path)}
      />
    );
  };

  const selectedOutputPath =
    preview.target != null &&
    outputFiles.some(file => file.path === preview.target?.path && file.turnId === preview.target.turnId)
      ? preview.target.path
      : undefined;

  // Sibling of the chat column (not inside the scroll root) so the left border runs the full pane
  // height. Hiding collapses width in place rather than unmounting so the chat can widen smoothly;
  // `invisible` drops the collapsed card from focus once the transition ends.
  return (
    <div
      data-slot="aui_session-artifacts"
      data-state={open ? 'open' : 'closed'}
      className={cn(
        SESSION_ARTIFACTS_TRANSITION_CLASS,
        'hidden min-h-0 shrink-0 self-stretch transition-[width,opacity,visibility] lg:block',
        open ? 'w-[20rem] border-l border-border opacity-100' : 'invisible h-0 w-0 overflow-hidden opacity-0',
      )}
    >
      <div className="flex h-full min-h-0 w-[20rem] flex-col p-2">
        <ArtifactPermissionsProvider artifacts={artifacts ?? []}>
          <SessionArtifactsCard
            artifacts={artifacts ?? []}
            loading={loading}
            selectedKey={selectedArtifactKey({ target: preview.target, artifacts: artifacts ?? [] })}
            foldersWithOpenFile={foldersWithOpenFile}
            shareEnabled={canManageSession}
            onOpen={artifact => openArtifact(artifact)}
            onShowMore={() => track(AnalyticsEvents.Artifact.SESSION_CARD_SHOW_MORE)}
            renderFolderFiles={renderFolderFiles}
            onToggleFolder={artifact =>
              track(AnalyticsEvents.Artifact.SESSION_CARD_FOLDER_TOGGLED, { artifact_id: artifact.id })
            }
            outputFiles={outputFiles}
            {...(selectedOutputPath === undefined ? {} : { selectedOutputPath })}
            {...(canPreviewOutputs ? { onOpenOutput: openOutput } : {})}
          />
        </ArtifactPermissionsProvider>
      </div>
    </div>
  );
}
