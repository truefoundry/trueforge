'use client';

import { ThreadPrimitive, unstable_useThreadMessageIds, useAuiState } from '@assistant-ui/react';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';

import { VirtualList, type VirtualListHandle } from '../atoms/primitives/VirtualList.js';
import { THREAD_VIEWPORT_SELECTOR } from '../atoms/ThreadShell.js';
import { useOptionalApprovalFocus } from './approvalFocus.js';
import { AssistantMessageContainer } from './AssistantMessageContainer.js';
import { UserEditComposerContainer } from './UserEditComposerContainer.js';
import { UserMessageContainer } from './UserMessageContainer.js';

/** Below this many messages the full list stays mounted, so short chats keep plain DOM and animations. */
export const VIRTUALIZE_MESSAGE_THRESHOLD = 20;

const ESTIMATED_MESSAGE_HEIGHT_REM = 8;
const MESSAGE_GAP_REM = 1;
const MESSAGE_OVERSCAN = 4;

const MESSAGE_COMPONENTS = {
  UserMessage: UserMessageContainer,
  AssistantMessage: AssistantMessageContainer,
  UserEditComposer: UserEditComposerContainer,
};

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

function getMessageId(id: string): string {
  return id;
}

function renderVirtualMessage(id: string): ReactNode {
  return <ThreadPrimitive.Unstable_MessageById messageId={id} components={MESSAGE_COMPONENTS} />;
}

function VirtualThreadMessages({ messageIds }: { messageIds: readonly string[] }) {
  const approvalFocus = useOptionalApprovalFocus();
  const registerScrollToMessage = approvalFocus?.registerScrollToMessage;
  const listRef = useRef<VirtualListHandle>(null);
  // The latest message may be streaming and changing height; unmounting it would drop its scroll anchor.
  const pinnedIndexes = useMemo(() => [messageIds.length - 1], [messageIds.length]);

  useEffect(() => {
    return registerScrollToMessage?.(messageIndex => {
      listRef.current?.scrollToIndex(messageIndex, { align: 'center', behavior: 'auto' });
    });
  }, [registerScrollToMessage]);

  return (
    <VirtualList
      handleRef={listRef}
      items={messageIds}
      getKey={getMessageId}
      renderItem={renderVirtualMessage}
      scrollSelector={THREAD_VIEWPORT_SELECTOR}
      estimateSizeRem={ESTIMATED_MESSAGE_HEIGHT_REM}
      gapRem={MESSAGE_GAP_REM}
      overscan={MESSAGE_OVERSCAN}
      pinnedIndexes={pinnedIndexes}
    />
  );
}

/** Renders the thread messages, windowed once the conversation is long enough to slow the page. */
export function ThreadMessageList() {
  const messageIds = unstable_useThreadMessageIds();

  if (messageIds.length >= VIRTUALIZE_MESSAGE_THRESHOLD) {
    return <VirtualThreadMessages messageIds={messageIds} />;
  }

  return (
    <ThreadPrimitive.Messages>
      {({ message }) => (
        <AnimatedMessageShell>
          <ThreadMessage isEditing={message.role === 'user' && message.composer.isEditing} />
        </AnimatedMessageShell>
      )}
    </ThreadPrimitive.Messages>
  );
}
