'use client';

import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type AppendMessage,
  type AttachmentAdapter,
  type RespondToToolApprovalOptions,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import type { ReactNode } from 'react';

const defaultAttachmentAdapter: AttachmentAdapter = {
  accept: '*',
  async add({ file }) {
    return {
      id: file.name,
      type: 'file',
      name: file.name,
      file,
      contentType: file.type,
      content: [],
      status: { type: 'requires-action', reason: 'composer-send' },
    };
  },
  async send(attachment) {
    return { ...attachment, status: { type: 'complete' }, content: [] };
  },
  remove() {
    return Promise.resolve();
  },
};

/** Test-only harness driving a real assistant-ui runtime from plain message fixtures. */
export function RuntimeHarness({
  messages,
  isRunning = false,
  isLoading = false,
  attachmentAdapter = defaultAttachmentAdapter,
  onRespondToToolApproval,
  onEdit,
  onNew = async () => {},
  children,
}: {
  messages: ThreadMessageLike[];
  isRunning?: boolean;
  isLoading?: boolean;
  attachmentAdapter?: AttachmentAdapter;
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
    adapters: { attachments: attachmentAdapter },
  });

  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
}
