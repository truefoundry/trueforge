'use client';

import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { useAuiState } from '../assistant-ui.js';
import { artifactPreviewKey, artifactPreviewTarget } from '../atoms/artifacts/artifactDisplay.js';
import { cn } from '../atoms/lib/cn.js';
import { useCompactLayout } from '../atoms/lib/CompactLayoutContext.js';
import { useFilePreview, type SandboxFilePreviewTarget } from '../filePreview/FilePreviewContext.js';
import { openFolderFilePath } from '../filePreview/folderFileTarget.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { isArtifactsChromeEnabled } from '../server/serverChrome.js';
import { useOptionalArtifactServer, useServerCapabilities } from '../server/ServerContext.js';
import type { Artifact } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { FilePreviewFolderBrowserContainer } from './FilePreviewFolderBrowserContainer.js';
import { useOptionalSessionArtifactsPanel } from './SessionArtifactsPanelContext.js';

/** Width of the card column (card plus its padding). The composer uses the same inset so it sits under the chat. */
export const SESSION_ARTIFACTS_COLUMN_INSET_CLASS = 'lg:pr-[20rem]';

/** The backend writes artifacts mid-run and the stream has no artifact event, so the list is polled while a run is active. */
export const SESSION_ARTIFACTS_RUN_POLL_MS = 5000;

/** Shared by the card column and the composer inset so both move in step when the card is toggled. */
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
  const preview = useFilePreview();
  const panel = useOptionalSessionArtifactsPanel();
  const { open: openFilePreview } = preview;
  const isRunning = useAuiState(state => state.thread.isRunning);
  const supported = useSessionArtifactsSupported();
  const { artifactServer, sessionId, artifacts, loading } = useSessionArtifactsQuery();

  // A turn can create artifacts, so the list is refreshed when the run ends rather than on every stream tick.
  const wasRunning = useRef(isRunning);
  useEffect(() => {
    if (wasRunning.current && !isRunning && sessionId != null) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    wasRunning.current = isRunning;
  }, [isRunning, queryClient, sessionId]);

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

  // Rendered inside the thread scroll root, beside the messages: the messages shift left and the
  // card stays pinned while the chat scrolls, with the scrollbar after it.
  // Hiding collapses the column width instead of unmounting, so the centered messages and the composer
  // inset glide together; `invisible` drops the collapsed card from focus once the transition ends.
  return (
    <div
      data-state={open ? 'open' : 'closed'}
      className={cn(
        SESSION_ARTIFACTS_TRANSITION_CLASS,
        'sticky top-0 hidden shrink-0 self-start overflow-hidden transition-[width,opacity,visibility] lg:block',
        open ? 'w-[20rem] opacity-100' : 'invisible h-0 w-0 opacity-0',
      )}
    >
      <div className="w-[20rem] p-4">
        <SessionArtifactsCard
          artifacts={artifacts ?? []}
          loading={loading}
          selectedKey={selectedArtifactKey({ target: preview.target, artifacts: artifacts ?? [] })}
          onOpen={artifact => openArtifact(artifact)}
          onShowMore={() => track(AnalyticsEvents.Artifact.SESSION_CARD_SHOW_MORE)}
          renderFolderFiles={renderFolderFiles}
          onToggleFolder={artifact =>
            track(AnalyticsEvents.Artifact.SESSION_CARD_FOLDER_TOGGLED, { artifact_id: artifact.id })
          }
        />
      </div>
    </div>
  );
}
