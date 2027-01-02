import { SUB_AGENT_TOOL_NAME } from './toolCallParsing.js';

type ApprovalRef = {
  id?: string;
  approved?: boolean;
  resolution?: string;
};

type ToolCallPart = {
  type: string;
  toolCallId?: string;
  toolName?: string;
  approval?: ApprovalRef;
  messages?: readonly {
    role: string;
    content: readonly ToolCallPart[];
  }[];
};

type ThreadMessageLike = {
  id?: string;
  role: string;
  content: readonly ToolCallPart[];
};

function isPendingApproval(approval: ApprovalRef | undefined, approvalId: string): boolean {
  return approval?.id === approvalId && approval.approved === undefined && approval.resolution === undefined;
}

export type ApprovalLocation = {
  /** Index of the root-thread message that contains the approval. */
  messageIndex: number;
  /** Stable id of the root-thread message, when present on the message. */
  messageId?: string;
  /** Root-level tool call id owning the approval (the outermost sub-agent id when nested). */
  toolCallId?: string;
  /** `create_sub_agent` toolCallIds that must be expanded for the approval to mount. */
  subAgentAncestors: string[];
};

/** Locates the pending approval `approvalId` in the thread, or `undefined` when no message holds it. */
export function findApprovalLocation(
  messages: readonly ThreadMessageLike[],
  approvalId: string,
): ApprovalLocation | undefined {
  const path: string[] = [];
  let rootToolCallId: string | undefined;

  function walk(content: readonly ToolCallPart[], ancestors: readonly string[]): boolean {
    for (const part of content) {
      if (part.type !== 'tool-call') continue;

      if (isPendingApproval(part.approval, approvalId)) {
        path.push(...ancestors);
        rootToolCallId =
          ancestors[0] ?? (part.toolCallId != null && part.toolCallId !== '' ? part.toolCallId : undefined);
        return true;
      }

      const nextAncestors =
        part.toolName === SUB_AGENT_TOOL_NAME && part.toolCallId != null && part.toolCallId !== ''
          ? [...ancestors, part.toolCallId]
          : ancestors;

      if (part.messages == null) continue;
      for (const message of part.messages) {
        if (message.role !== 'assistant') continue;
        if (walk(message.content, nextAncestors)) return true;
      }
    }
    return false;
  }

  for (const [messageIndex, message] of messages.entries()) {
    if (message.role !== 'assistant') continue;
    if (walk(message.content, [])) {
      return {
        messageIndex,
        ...(message.id != null && message.id !== '' ? { messageId: message.id } : {}),
        ...(rootToolCallId !== undefined ? { toolCallId: rootToolCallId } : {}),
        subAgentAncestors: path,
      };
    }
  }
  return undefined;
}

/**
 * Returns `create_sub_agent` toolCallIds that must be expanded for `approvalId`
 * to mount in the DOM. Empty when the approval is on the root thread.
 */
export function findSubAgentAncestorsForApproval(messages: readonly ThreadMessageLike[], approvalId: string): string[] {
  return findApprovalLocation(messages, approvalId)?.subAgentAncestors ?? [];
}
