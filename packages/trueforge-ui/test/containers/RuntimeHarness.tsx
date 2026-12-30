'use client';

import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type AppendMessage,
  type RespondToToolApprovalOptions,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import type { ReactNode } from 'react';

/** Test-only harness driving a real assistant-ui runtime from plain message fixtures. */
export function RuntimeHarness({
  messages,
  isRunning = false,
  isLoading = false,
  threadId,
  threads,
  onRespondToToolApproval,
  onEdit,
  onNew = async () => {},
  children,
}: {
  messages: ThreadMessageLike[];
  isRunning?: boolean;
  isLoading?: boolean;
  threadId?: string;
  threads?: ReadonlyArray<{ id: string; status: 'regular' }>;
  onRespondToToolApproval?: (options: RespondToToolApprovalOptions) => void;
  onEdit?: (message: AppendMessage) => Promise<void>;
  onNew?: (message: AppendMessage) => Promise<void>;
  children: ReactNode;
}) {
  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages,
    isRunning,
    isLoading,
    convertMessage: message => message,
    onNew,
    onEdit,
    onRespondToToolApproval,
    ...(threadId != null
      ? {
          adapters: {
            threadList: {
              threadId,
              threads: threads ?? [{ id: threadId, status: 'regular' }],
            },
          },
        }
      : {}),
  });

  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
}
