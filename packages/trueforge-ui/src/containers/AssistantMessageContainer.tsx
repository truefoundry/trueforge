'use client';

import { useActionBarCopy, useMessageError, useThreadIsRunning, type PartState } from '@assistant-ui/core/react';
import { MessagePrimitive, useAuiState, type GroupByContext } from '@assistant-ui/react';
import {
  CANCELLATION_REASON_CUSTOM_KEY,
  TURN_CANCELLATION_REASON,
  useTrueForgeResumeUnavailable,
} from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { withSessionProps } from '../analytics/sessionProps.js';
import { useSlowActivityLabel } from '../hooks/useSlowActivityLabel.js';
import { useOptionalShellMode } from '../server/ShellModeContext.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { computeAgentStepsSplit, countAgentSteps } from '../utils/computeAgentStepsSplit.js';
import {
  isCodeModeGroupPart,
  isParallelToolGroupPart,
  readCodeModeParents,
  readParallelToolGroups,
  toolCallGroupKeysForPart,
} from '../utils/parallelToolGroups.js';
import { loaderActivityKey, loaderActivityProgress, resolveLoaderLabel } from '../utils/resolveActivityLabel.js';
import { ASK_USER_TOOL_NAME, savedPushArtifacts } from '../utils/toolCallParsing.js';
import { AgentStepsGroup } from './AgentStepsContainer.js';
import { AssistantLeafPartContainer } from './AssistantLeafPartContainer.js';
import { AssistantTextContainer } from './AssistantTextContainer.js';
import { CodeModeGroupContainer } from './CodeModeGroupContainer.js';
import { MessagePushArtifactsContainer } from './MessagePushArtifactsContainer.js';
import { PushArtifactSandboxCoverageProvider } from './PushArtifactSandboxCoverage.js';
import { ReasoningContainer } from './ReasoningContainer.js';
import { useSessionReplay } from './sessionReplayContext.js';
import { ToolGroupContainer, type ThreadGroupPart } from './ToolGroupContainer.js';

export function cancellationLabel(reason: string | undefined): string {
  switch (reason) {
    case undefined:
      return 'Response stopped';
    case TURN_CANCELLATION_REASON.CLIENT_CANCELLED:
      return 'You stopped this response';
    case TURN_CANCELLATION_REASON.SERVER_EXECUTION_TIMEOUT:
      return 'Response timed out';
    case TURN_CANCELLATION_REASON.ABANDONED:
      return 'Server stopped the turn before shutting down. Please retry';
    case TURN_CANCELLATION_REASON.CANCELLED_FOR_NEXT_TURN:
      return 'Stopped for a newer message';
    default:
      return reason;
  }
}

export type AssistantMessageChrome = {
  parts: readonly PartState[];
  error: unknown;
  createdAt: Date | undefined;
  isThreadRunning: boolean;
  isMessageRunning: boolean;
  isSessionReplay: boolean;
  hideCancelled: boolean;
  cancelledBanner: string | undefined;
  showIndicator: boolean;
  loaderLabel: string;
  isCopied: boolean;
  onCopy: () => void;
  hasSavedPushes: boolean;
};

/** Shared state for assistant message bubble chrome (banners, indicator, copy action, push coverage). */
export function useAssistantMessageChrome(): AssistantMessageChrome {
  const isThreadRunning = useThreadIsRunning();
  const resumeUnavailable = useTrueForgeResumeUnavailable();
  const error = useMessageError();
  const createdAt = useAuiState(s => s.message.createdAt);
  const sessionId = useAuiState(s => s.threadListItem.remoteId);
  const isMessageRunning = useAuiState(s => s.message.status?.type === 'running');
  const messageStatus = useAuiState(s => s.message.status);
  const cancellationReason = useAuiState(s => {
    const value = s.message.metadata?.custom?.[CANCELLATION_REASON_CUSTOM_KEY];
    return typeof value === 'string' ? value : undefined;
  });
  const isSessionReplay = useSessionReplay();
  const track = useTrackAnalytics();
  const shell = useOptionalShellMode();
  const shellAgentId = shell?.mode.status === 'active' ? shell.mode.agentId : undefined;
  const shellAgentName = shell?.mode.status === 'active' ? shell.mode.agentName : undefined;
  const { copy, isCopied } = useActionBarCopy({
    copyToClipboard: text => navigator.clipboard.writeText(text),
  });
  const onCopy = useCallback(() => {
    const shellAgent =
      shellAgentId !== undefined || shellAgentName !== undefined
        ? { agentId: shellAgentId, agentName: shellAgentName }
        : {};
    track(AnalyticsEvents.Message.COPIED, withSessionProps({ role: 'assistant' }, { sessionId, ...shellAgent }));
    copy();
  }, [copy, sessionId, shellAgentId, shellAgentName, track]);

  const parts = useAuiState(s => s.message.parts);
  const isCancelled = messageStatus?.type === 'incomplete' && messageStatus.reason === 'cancelled';
  // The newer user message already explains why; session replay keeps it for debugging.
  const hideCancelled =
    isCancelled && !isSessionReplay && cancellationReason === TURN_CANCELLATION_REASON.CANCELLED_FOR_NEXT_TURN;
  const cancelledBanner = isCancelled && !hideCancelled ? cancellationLabel(cancellationReason) : undefined;

  // Built-in indicator modes hide the loader while reasoning streams; we want it there too.
  // Hide when resume is unavailable (message stays "running" but no events arrive) or the
  // thread is idle — a stale running status after cancel must not revive the spinner.
  const showIndicator =
    isMessageRunning && isThreadRunning && !resumeUnavailable && parts[parts.length - 1]?.type !== 'text';
  const loaderLabel = useSlowActivityLabel({
    label: resolveLoaderLabel(parts),
    activityKey: showIndicator ? loaderActivityKey(parts) : null,
    progressKey: showIndicator ? loaderActivityProgress(parts) : null,
  });

  return {
    parts,
    error,
    createdAt,
    isThreadRunning,
    isMessageRunning,
    isSessionReplay,
    hideCancelled,
    cancelledBanner,
    showIndicator,
    loaderLabel,
    isCopied,
    onCopy,
    hasSavedPushes: savedPushArtifacts(parts).length > 0,
  };
}

export function AssistantMessageContainer() {
  const AssistantMessageBubble = useSlot('AssistantMessageBubble');
  const MessageActionBar = useSlot('MessageActionBar');
  const MessageErrorBanner = useSlot('MessageErrorBanner');
  const MessageCancelledBanner = useSlot('MessageCancelledBanner');
  const MessageIndicator = useSlot('MessageIndicator');
  const {
    parts,
    error,
    createdAt,
    isThreadRunning,
    isMessageRunning,
    hideCancelled,
    cancelledBanner,
    showIndicator,
    loaderLabel,
    isCopied,
    onCopy,
    hasSavedPushes,
  } = useAssistantMessageChrome();
  const parallelToolGroups = useAuiState(s => readParallelToolGroups(s.message.metadata.custom));
  const codeModeParents = useAuiState(s => readCodeModeParents(s.message.metadata.custom));

  const stepParts = parts.map(p => ({
    type: p.type,
    text: p.type === 'text' ? p.text : undefined,
    name: p.type === 'data' ? p.name : undefined,
    hidden: isAskUserTool(p),
  }));
  const { cutIndex, hasFinal } = computeAgentStepsSplit(stepParts, isMessageRunning);

  const groupBy = (part: PartState, _context: GroupByContext): readonly `group-${string}`[] | null => {
    const index = parts.findIndex(p => p === part);
    if (index === -1) return null;

    if (part.type === 'text' && index >= cutIndex) {
      return null;
    }

    if (index < cutIndex) {
      // Ask-user stays outside Agent steps. Answered cards stay visible; a pending
      // question is owned by the composer and must not count as an empty tool call.
      if (isAskUserTool(part)) return null;
      if (part.type === 'reasoning') {
        return ['group-agentSteps', 'group-reasoning'];
      }
      // When a tool call was requested alongside others in one response, we nest it in a parallel group inside
      // agent steps so the batch renders as one "N tool calls in parallel" row. Calls a Code Mode script made
      // nest one level further, under the sandbox exec that ran them.
      return ['group-agentSteps', ...toolCallGroupKeysForPart({ part, parts, parallelToolGroups, codeModeParents })];
    }

    return null;
  };

  if (hideCancelled && parts.length === 0 && error === undefined) {
    return null;
  }

  return (
    <MessagePrimitive.Root data-role="assistant">
      <AssistantMessageBubble
        error={error !== undefined ? <MessageErrorBanner message={String(error)} /> : undefined}
        statusBanner={cancelledBanner !== undefined ? <MessageCancelledBanner message={cancelledBanner} /> : undefined}
        actionBar={
          isThreadRunning && isMessageRunning ? undefined : (
            <MessageActionBar isCopied={isCopied} onCopy={onCopy} createdAt={createdAt} />
          )
        }
      >
        <PushArtifactSandboxCoverageProvider hasSavedPushes={hasSavedPushes}>
          <MessagePrimitive.GroupedParts groupBy={groupBy} indicator="never">
            {({ part, children }) => {
              switch (part.type) {
                case 'group-agentSteps': {
                  const { toolCount, thinkingCount } = countAgentSteps(part.indices.flatMap(i => stepParts[i] ?? []));
                  return (
                    <AgentStepsGroup
                      toolCount={toolCount}
                      thinkingCount={thinkingCount}
                      hasFinal={hasFinal}
                      partIndices={part.indices}
                    >
                      {children}
                    </AgentStepsGroup>
                  );
                }
                case 'group-reasoning':
                  return <ReasoningContainer group={part as ThreadGroupPart} />;
                case 'text': {
                  const index = parts.findIndex(p => p === part);
                  // Intermediate text inside Agent steps: muted + indented vs final answer
                  if (index >= 0 && index < cutIndex) {
                    return (
                      <div className="mb-2 ml-[1.75rem] text-xs text-text-secondary [&_.markdown-body]:text-inherit">
                        <AssistantTextContainer />
                      </div>
                    );
                  }
                  return <AssistantTextContainer />;
                }
                case 'reasoning':
                case 'tool-call':
                case 'image':
                case 'data':
                  return <AssistantLeafPartContainer part={part} />;
                default:
                  if (isParallelToolGroupPart(part)) {
                    return <ToolGroupContainer group={part}>{children}</ToolGroupContainer>;
                  }
                  if (isCodeModeGroupPart(part)) {
                    return <CodeModeGroupContainer>{children}</CodeModeGroupContainer>;
                  }
                  return null;
              }
            }}
          </MessagePrimitive.GroupedParts>
          <MessagePushArtifactsContainer />
          {showIndicator ? <MessageIndicator label={loaderLabel} /> : null}
        </PushArtifactSandboxCoverageProvider>
      </AssistantMessageBubble>
    </MessagePrimitive.Root>
  );
}

function isAskUserTool(part: PartState): boolean {
  return part.type === 'tool-call' && part.toolName === ASK_USER_TOOL_NAME;
}
