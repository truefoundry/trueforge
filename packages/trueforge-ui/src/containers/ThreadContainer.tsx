'use client';

import { ThreadPrimitive, useAuiState } from '@assistant-ui/react';
import { useTrueForgeApprovals } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useEffect, type ReactNode } from 'react';
import { preloadMarkdownOpenUI } from '../atoms/Markdown.js';
import { FilePreviewBoundary } from '../filePreview/FilePreviewContext.js';
import { ComposerBusyProvider } from '../hooks/useComposerBusyState.js';
import { useSyncThreadListLastTurnStatus } from '../hooks/useSyncThreadListLastTurnStatus.js';
import { useThreadSwitchBottomScroll } from '../hooks/useThreadSwitchBottomScroll.js';
import { useOptionalShellMode } from '../server/ShellModeContext.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { isNewChatView } from '../utils/isNewChatView.js';
import { ApprovalFocusProvider } from './approvalFocus.js';
import { AssistantMessageContainer } from './AssistantMessageContainer.js';
import { FilePreviewHost } from './FilePreviewHost.js';
import { HistoryLoaderContainer } from './HistoryLoaderContainer.js';
import { ResumeUnavailableContainer } from './ResumeUnavailableContainer.js';
import { SessionArtifactsContainer } from './SessionArtifactsContainer.js';
import { SessionArtifactsLiveRunTracker } from './SessionArtifactsLiveRunTracker.js';
import { UserEditComposerContainer } from './UserEditComposerContainer.js';
import { UserMessageContainer } from './UserMessageContainer.js';

export { isNewChatView } from '../utils/isNewChatView.js';

/** Mount-only lift. Keyed by message.id via ThreadPrimitive.Messages — not content (streaming). */
function AnimatedMessageShell({ children }: { children: ReactNode }) {
  return <div className="animate-in fade-in slide-in-from-bottom-1 fill-mode-both duration-200">{children}</div>;
}

function ThreadMessage({ isEditing }: { isEditing: boolean }) {
  const role = useAuiState(s => s.message.role);
  if (role === 'user') {
    if (isEditing) {
      return <UserEditComposerContainer />;
    }
    return <UserMessageContainer />;
  }
  return <AssistantMessageContainer />;
}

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

  const threadId = useAuiState(s => s.threadListItem.id);
  const isEmpty = useAuiState(isNewChatView);
  const isLoading = useAuiState(s => s.thread.isLoading);
  const isRunning = useAuiState(s => s.thread.isRunning);
  const { pending: pendingApprovals } = useTrueForgeApprovals();
  const remoteId = useAuiState(s => s.threadListItem.remoteId);
  const messageCount = useAuiState(s => s.thread.messages.length);
  const lastMessageId = useAuiState(s => s.thread.messages.at(-1)?.id ?? '');
  // Skeleton only while a thread that has no messages yet is loading.
  const showMessageSkeleton = isLoading && messageCount === 0;
  const { viewportRef, unpin } = useThreadSwitchBottomScroll({
    threadId,
    enabled: !isEmpty && !showMessageSkeleton && messageCount > 0,
    pinToBottomOnRevisit: isRunning && pendingApprovals.length === 0,
    contentKey: `${messageCount}:${lastMessageId}`,
  });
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
        <ApprovalFocusProvider onFocus={unpin}>
          <ThreadPrimitive.Root asChild>
            <ThreadRootShell isEmpty={isEmpty}>
              <SessionArtifactsLiveRunTracker />
              <div data-slot="aui_file-preview-row" className="relative flex min-h-0 w-full min-w-0 flex-1">
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  <ThreadPrimitive.Viewport ref={viewportRef} asChild autoScroll scrollToBottomOnThreadSwitch={false}>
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
                              <ThreadPrimitive.Messages>
                                {({ message }) => (
                                  <AnimatedMessageShell>
                                    <ThreadMessage isEditing={message.role === 'user' && message.composer.isEditing} />
                                  </AnimatedMessageShell>
                                )}
                              </ThreadPrimitive.Messages>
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
