'use client';

import { ThreadPrimitive, useAuiState } from '@assistant-ui/react';
import { useEffect, type ReactNode } from 'react';
import { preloadMarkdownOpenUI } from '../atoms/Markdown.js';
import { FilePreviewBoundary } from '../filePreview/FilePreviewContext.js';
import { ComposerBusyProvider } from '../hooks/useComposerBusyState.js';
import { useSyncThreadListLastTurnStatus } from '../hooks/useSyncThreadListLastTurnStatus.js';
import { useOptionalShellMode } from '../server/ShellModeContext.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { isNewChatView } from '../utils/isNewChatView.js';
import { ApprovalFocusProvider } from './approvalFocus.js';
import { FilePreviewHost } from './FilePreviewHost.js';
import { HistoryLoaderContainer } from './HistoryLoaderContainer.js';
import { ResumeUnavailableContainer } from './ResumeUnavailableContainer.js';
import { SessionArtifactsContainer } from './SessionArtifactsContainer.js';
import { SessionArtifactsLiveRunTracker } from './SessionArtifactsLiveRunTracker.js';
import { ThreadMessageList } from './ThreadMessageList.js';

export { isNewChatView } from '../utils/isNewChatView.js';

export type ThreadContainerProps = {
  /** Composer for the empty-welcome and docked bottom areas. `<Thread />` passes `<ComposerContainer />`. */
  composer?: ReactNode;
};

export function ThreadContainer({ composer }: ThreadContainerProps) {
  useEffect(() => {
    void preloadMarkdownOpenUI();
  }, []);
  useSyncThreadListLastTurnStatus();

  const shell = useOptionalShellMode();
  const WelcomeScreen = useSlot('WelcomeScreen');
  const MessageListSkeleton = useSlot('MessageListSkeleton');
  const ScrollToBottomButton = useSlot('ScrollToBottomButton');
  const MessageGroup = useSlot('MessageGroup');
  const ThreadComposerAreaShell = useSlot('ThreadComposerAreaShell');
  const ThreadRootShell = useSlot('ThreadRootShell');
  const ThreadViewportShell = useSlot('ThreadViewportShell');

  const isEmpty = useAuiState(isNewChatView);
  const isLoading = useAuiState(s => s.thread.isLoading);
  const remoteId = useAuiState(s => s.threadListItem.remoteId);
  const messageCount = useAuiState(s => s.thread.messages.length);
  // Skeleton only while a thread that has no messages yet is loading.
  const showMessageSkeleton = isLoading && messageCount === 0;
  const welcomeHeading =
    shell?.mode.status === 'active'
      ? shell.mode.agentName != null && shell.mode.agentName.length > 0
        ? shell.mode.agentName
        : shell.mode.isMutable && shell.mode.isCreateAgent
          ? 'Start building a new Agent'
          : undefined
      : undefined;

  return (
    <FilePreviewBoundary>
      <ComposerBusyProvider>
        <ApprovalFocusProvider>
          <ThreadPrimitive.Root asChild>
            <ThreadRootShell isEmpty={isEmpty}>
              <SessionArtifactsLiveRunTracker />
              <div data-slot="aui_file-preview-row" className="relative flex min-h-0 w-full min-w-0 flex-1">
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  <ThreadPrimitive.Viewport asChild autoScroll>
                    <ThreadViewportShell isEmpty={isEmpty}>
                      {isEmpty && <WelcomeScreen heading={welcomeHeading} />}
                      {isEmpty && !showMessageSkeleton && composer}
                      {showMessageSkeleton ? (
                        <MessageListSkeleton />
                      ) : (
                        !isEmpty && (
                          <>
                            <HistoryLoaderContainer />
                            <MessageGroup>
                              <ThreadMessageList />
                              <ResumeUnavailableContainer />
                            </MessageGroup>
                          </>
                        )
                      )}
                    </ThreadViewportShell>
                  </ThreadPrimitive.Viewport>

                  {/* Startup has no remote id yet. An open session keeps the composer while history loads. */}
                  {!isEmpty && (remoteId != null || !showMessageSkeleton) && (
                    <div className="flex shrink-0 flex-col px-3">
                      <ThreadComposerAreaShell isEmpty={isEmpty}>
                        <ThreadPrimitive.ScrollToBottom asChild>
                          <ScrollToBottomButton />
                        </ThreadPrimitive.ScrollToBottom>
                        {composer}
                      </ThreadComposerAreaShell>
                    </div>
                  )}
                </div>
                <SessionArtifactsContainer />
                <FilePreviewHost />
              </div>
            </ThreadRootShell>
          </ThreadPrimitive.Root>
        </ApprovalFocusProvider>
      </ComposerBusyProvider>
    </FilePreviewBoundary>
  );
}
