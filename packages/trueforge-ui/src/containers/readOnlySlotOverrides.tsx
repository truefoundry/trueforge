import { useAuiState } from '@assistant-ui/react';
import { isMcpServerAuthInfoList } from '@truefoundry/trueforge-assistant-ui-runtime';

import { AssistantMessageBubble, type AssistantMessageBubbleProps } from '../atoms/AssistantMessageBubble.js';
import { Markdown, type MarkdownProps } from '../atoms/Markdown.js';
import { MessageActionBar } from '../atoms/MessageActionBar.js';
import { ToolApprovalBar, type ToolApprovalBarProps } from '../atoms/ToolApprovalBar.js';
import { ToolCallCard, type ToolCallCardProps } from '../atoms/ToolCallCard.js';
import type { UserMessageActionBarProps } from '../atoms/UserMessageActionBar.js';
import type { SlotOverrides } from '../theme/SlotsProvider.js';
import { useSlot } from '../theme/SlotsProvider.js';

function ReadOnlyMarkdown(props: MarkdownProps) {
  return (
    <Markdown
      {...props}
      readOnly
      onDownloadArtifact={undefined}
      sandboxDownloadReadOnlyTooltip="Download File is not available in read-only mode"
    />
  );
}

/** Copy + timestamp only — edit/retry are not meaningful in session details. */
function ReadOnlyUserMessageActionBar({ isCopied, onCopy, createdAt, className }: UserMessageActionBarProps) {
  return <MessageActionBar isCopied={isCopied} onCopy={onCopy} createdAt={createdAt} className={className} />;
}

/** HITL Allow/Deny is only for live chat — session detail is a historical replay. */
function ReadOnlyToolApprovalBar(props: ToolApprovalBarProps) {
  return <ToolApprovalBar {...props} readOnly />;
}

/** Nothing will answer a paused approval in a replay, so drop the "Awaiting Response" spinner. */
function ReadOnlyToolCallCard(props: ToolCallCardProps) {
  return <ToolCallCard {...props} awaiting={props.approvalSlot ? false : props.awaiting} />;
}

/** In session detail replay, render any pending MCP authorization prompt in readOnly mode. */
function ReadOnlyAssistantMessageBubble(props: AssistantMessageBubbleProps) {
  const McpAuthPrompt = useSlot('McpAuthPrompt');
  const custom = useAuiState(s => s.message.metadata.custom);
  const rawServers = custom?.pendingMcpAuth === true ? custom?.mcpServers : undefined;
  const mcpServers = isMcpServerAuthInfoList(rawServers) ? rawServers : undefined;

  return (
    <AssistantMessageBubble {...props}>
      {props.children}
      {mcpServers != null && mcpServers.length > 0 ? (
        <McpAuthPrompt servers={mcpServers} readOnly={true} onConnect={() => {}} />
      ) : null}
    </AssistantMessageBubble>
  );
}

export const READ_ONLY_SLOT_OVERRIDES: SlotOverrides = {
  AssistantMessageBubble: ReadOnlyAssistantMessageBubble,
  UserMessageActionBar: ReadOnlyUserMessageActionBar,
  Markdown: ReadOnlyMarkdown,
  ToolApprovalBar: ReadOnlyToolApprovalBar,
  ToolCallCard: ReadOnlyToolCallCard,
};
