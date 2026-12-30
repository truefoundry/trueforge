'use client';

import { useActionBarCopy, useMessageError, useThreadIsRunning } from '@assistant-ui/core/react';
import { MessagePrimitive, ThreadPrimitive, useAuiState, type DataMessagePartProps } from '@assistant-ui/react';
import {
  CANCELLATION_REASON_CUSTOM_KEY,
  CONTEXT_COMPACTION_DATA_NAME,
  EVENT_TYPE,
  TURN_CANCELLATION_REASON,
  useTrueForgeResumeUnavailable,
} from '@truefoundry/trueforge-assistant-ui-runtime';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { withSessionProps } from '../analytics/sessionProps.js';
import { cn } from '../atoms/lib/cn.js';
import { VirtualList, type VirtualListHandle } from '../atoms/primitives/VirtualList.js';
import { THREAD_VIEWPORT_SELECTOR } from '../atoms/ThreadShell.js';
import { useSlowActivityLabel } from '../hooks/useSlowActivityLabel.js';
import { useOptionalShellMode } from '../server/ShellModeContext.js';
import { useSlot } from '../theme/SlotsProvider.js';
import {
  agentStepsDurationMs,
  agentStepsGroupIsLive,
  readAgentStepReasoningTimes,
} from '../utils/agentStepsDuration.js';
import type { ApprovalLocation } from '../utils/findApprovalAncestors.js';
import { loaderActivityKey, loaderActivityProgress, resolveLoaderLabel } from '../utils/resolveActivityLabel.js';
import {
  buildThreadRows,
  createThreadRowsStabilizer,
  findRowTargetForApproval,
  type TrueForgeThreadRow,
} from '../utils/threadRows.js';
import { formatDuration, savedPushArtifacts } from '../utils/toolCallParsing.js';
import { useOptionalApprovalFocus } from './approvalFocus.js';
import { AssistantMessageContainer, cancellationLabel } from './AssistantMessageContainer.js';
import { AssistantTextContainer } from './AssistantTextContainer.js';
import { CodeModeGroupContainer } from './CodeModeGroupContainer.js';
import { ContextCompactionContainer } from './ContextCompactionContainer.js';
import { MessageImageContainer } from './MessageImageContainer.js';
import { MessagePushArtifactsContainer } from './MessagePushArtifactsContainer.js';
import {
  MessagePushArtifactCoverageBoundary,
  ThreadPushArtifactCoverageProvider,
} from './PushArtifactSandboxCoverage.js';
import { ReasoningContainer } from './ReasoningContainer.js';
import { useSessionReplay } from './sessionReplayContext.js';
import { ThreadSwitchModelContainer } from './ThreadSwitchModelContainer.js';
import { ToolCallContainer } from './ToolCallContainer.js';
import { ToolGroupContainer, type ThreadGroupPart } from './ToolGroupContainer.js';
import { UserEditComposerContainer } from './UserEditComposerContainer.js';
import { UserMessageContainer } from './UserMessageContainer.js';

const ESTIMATED_ROW_HEIGHT_REM = 5;
const ROW_OVERSCAN = 6;

function NullPart() {
  return null;
}

function DataPartSwitch({ name }: DataMessagePartProps) {
  if (name === CONTEXT_COMPACTION_DATA_NAME) {
    return <ContextCompactionContainer />;
  }
  if (name === EVENT_TYPE.THREAD_SWITCH_MODEL) {
    return <ThreadSwitchModelContainer />;
  }
  return null;
}

function IntermediateStepTextPart() {
  return (
    <div className="ml-[1.75rem] text-xs text-text-secondary [&_.markdown-body]:text-inherit">
      <AssistantTextContainer />
    </div>
  );
}

const LEAF_PART_COMPONENTS: MessagePrimitive.Parts.Props['components'] = {
  Text: AssistantTextContainer,
  Reasoning: AssistantTextContainer,
  Image: MessageImageContainer,
  tools: { Override: ToolCallContainer },
  data: {
    Fallback: DataPartSwitch,
  },
  Source: NullPart,
  File: NullPart,
  Unstable_Audio: NullPart,
  Empty: NullPart,
};

const INTERMEDIATE_STEP_PART_COMPONENTS: MessagePrimitive.Parts.Props['components'] = {
  ...LEAF_PART_COMPONENTS,
  Text: IntermediateStepTextPart,
};

type CurrentRowContextValue = {
  row: TrueForgeThreadRow;
  onToggleSteps: (stepsKey: string, nextExpanded: boolean) => void;
};

const CurrentRowContext = createContext<CurrentRowContextValue | null>(null);

function makeGroupPart<TKey extends `group-${string}`>(type: TKey, indices: readonly number[]): ThreadGroupPart {
  return {
    type,
    indices,
    status: { type: 'complete' },
  };
}

function StepRowFrame({ isFirst, isLast, children }: { isFirst: boolean; isLast: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        'border-x border-border bg-card-bg px-3 text-text-primary',
        isFirst ? 'border-t pt-3' : 'pt-3',
        isLast && 'mb-3 rounded-b-lg border-b pb-3',
      )}
    >
      {children}
    </div>
  );
}

function AgentStepsHeaderRow({
  row,
  onToggle,
}: {
  row: Extract<TrueForgeThreadRow, { type: 'agent-steps-header' }>;
  onToggle: (stepsKey: string, nextExpanded: boolean) => void;
}) {
  const AgentStepsCard = useSlot('AgentStepsCard');
  const parts = useAuiState(s => s.message.parts);
  const custom = useAuiState(s => s.message.metadata.custom);
  const messageStatus = useAuiState(s => s.message.status);
  const createdAt = useAuiState(s => s.message.createdAt);

  const messageRunning = messageStatus?.type === 'running';
  const interrupted =
    messageStatus?.type === 'incomplete' && (messageStatus.reason === 'cancelled' || messageStatus.reason === 'error');
  const live = agentStepsGroupIsLive({ parts, indices: row.partIndices, running: messageRunning });
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!live) return undefined;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [live]);

  const createdAtMs = createdAt instanceof Date ? createdAt.getTime() : Date.parse(String(createdAt));
  const durationMs = agentStepsDurationMs({
    parts,
    indices: row.partIndices,
    reasoningStartedAtMs: readAgentStepReasoningTimes(custom),
    running: live,
    nowMs,
    ...(interrupted && Number.isFinite(createdAtMs) ? { fallbackEndedAtMs: createdAtMs } : {}),
  });

  const handleToggle = useCallback(() => {
    onToggle(row.stepsKey, !row.expanded);
  }, [onToggle, row.stepsKey, row.expanded]);

  return (
    <AgentStepsCard
      toolCount={row.toolCount}
      thinkingCount={row.thinkingCount}
      durationText={durationMs === undefined ? undefined : formatDuration(durationMs)}
      expanded={row.expanded}
      detachedBody
      onToggle={handleToggle}
    >
      {null}
    </AgentStepsCard>
  );
}

function AssistantBodyPartRow({ messageId, partIndex }: { messageId: string; partIndex: number }) {
  const parts = useAuiState(s => s.message.parts);
  const hasSavedPushes = savedPushArtifacts(parts).length > 0;

  return (
    <MessagePushArtifactCoverageBoundary messageId={messageId} hasSavedPushes={hasSavedPushes}>
      <div className="min-w-0 max-w-full bg-assistant-message-bg text-assistant-message-text">
        <MessagePrimitive.PartByIndex index={partIndex} components={LEAF_PART_COMPONENTS} />
      </div>
    </MessagePushArtifactCoverageBoundary>
  );
}

function AssistantFooterRow({ messageId }: { messageId: string }) {
  const AssistantMessageBubble = useSlot('AssistantMessageBubble');
  const MessageActionBar = useSlot('MessageActionBar');
  const MessageErrorBanner = useSlot('MessageErrorBanner');
  const MessageCancelledBanner = useSlot('MessageCancelledBanner');
  const MessageIndicator = useSlot('MessageIndicator');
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
  const parts = useAuiState(s => s.message.parts);
  const isSessionReplay = useSessionReplay();
  const track = useTrackAnalytics();
  const shell = useOptionalShellMode();
  const shellAgentId = shell?.mode.status === 'active' ? shell.mode.agentId : undefined;
  const shellAgentName = shell?.mode.status === 'active' ? shell.mode.agentName : undefined;

  const { copy, isCopied } = useActionBarCopy({
    copyToClipboard: text => navigator.clipboard.writeText(text),
  });
  const handleCopy = useCallback(() => {
    const shellAgent =
      shellAgentId !== undefined || shellAgentName !== undefined
        ? { agentId: shellAgentId, agentName: shellAgentName }
        : {};
    track(AnalyticsEvents.Message.COPIED, withSessionProps({ role: 'assistant' }, { sessionId, ...shellAgent }));
    copy();
  }, [copy, sessionId, shellAgentId, shellAgentName, track]);

  const isCancelled = messageStatus?.type === 'incomplete' && messageStatus.reason === 'cancelled';
  const hideCancelled =
    isCancelled && !isSessionReplay && cancellationReason === TURN_CANCELLATION_REASON.CANCELLED_FOR_NEXT_TURN;
  const cancelledBanner = isCancelled && !hideCancelled ? cancellationLabel(cancellationReason) : undefined;

  const showIndicator =
    isMessageRunning && isThreadRunning && !resumeUnavailable && parts[parts.length - 1]?.type !== 'text';
  const loaderLabel = useSlowActivityLabel({
    label: resolveLoaderLabel(parts),
    activityKey: showIndicator ? loaderActivityKey(parts) : null,
    progressKey: showIndicator ? loaderActivityProgress(parts) : null,
  });

  const hasSavedPushes = savedPushArtifacts(parts).length > 0;
  const actionBar =
    isThreadRunning && isMessageRunning ? undefined : (
      <MessageActionBar isCopied={isCopied} onCopy={handleCopy} createdAt={createdAt} />
    );

  if (
    !hasSavedPushes &&
    !showIndicator &&
    error === undefined &&
    cancelledBanner === undefined &&
    actionBar === undefined
  ) {
    return null;
  }

  return (
    <MessagePushArtifactCoverageBoundary messageId={messageId} hasSavedPushes={hasSavedPushes}>
      <AssistantMessageBubble
        error={error !== undefined ? <MessageErrorBanner message={String(error)} /> : undefined}
        statusBanner={cancelledBanner !== undefined ? <MessageCancelledBanner message={cancelledBanner} /> : undefined}
        actionBar={actionBar}
      >
        <MessagePushArtifactsContainer />
        {showIndicator ? <MessageIndicator label={loaderLabel} /> : null}
      </AssistantMessageBubble>
    </MessagePushArtifactCoverageBoundary>
  );
}

/**
 * Renders the single row described by `CurrentRowContext` inside the message scope
 * opened by `ThreadPrimitive.Unstable_MessageById`. Kept module-scoped so `components`
 * stays referentially stable across re-renders.
 */
function AssistantRowContent() {
  const ctx = useContext(CurrentRowContext);
  if (ctx == null) return null;
  const { row, onToggleSteps } = ctx;

  switch (row.type) {
    case 'message':
      return <AssistantMessageContainer />;
    case 'agent-steps-header':
      return <AgentStepsHeaderRow row={row} onToggle={onToggleSteps} />;
    case 'step-reasoning':
      return (
        <StepRowFrame isFirst={row.isFirstInSteps} isLast={row.isLastInSteps}>
          <ReasoningContainer group={makeGroupPart('group-reasoning', row.indices)} />
        </StepRowFrame>
      );
    case 'step-parallel':
      return (
        <StepRowFrame isFirst={row.isFirstInSteps} isLast={row.isLastInSteps}>
          <ToolGroupContainer group={makeGroupPart(row.groupType, row.indices)}>
            {row.children.map(child =>
              child.type === 'codemode' ? (
                <CodeModeGroupContainer key={child.key}>
                  {child.indices.map(partIndex => (
                    <MessagePrimitive.PartByIndex key={partIndex} index={partIndex} components={LEAF_PART_COMPONENTS} />
                  ))}
                </CodeModeGroupContainer>
              ) : (
                <MessagePrimitive.PartByIndex
                  key={child.key}
                  index={child.partIndex}
                  components={LEAF_PART_COMPONENTS}
                />
              ),
            )}
          </ToolGroupContainer>
        </StepRowFrame>
      );
    case 'step-codemode':
      return (
        <StepRowFrame isFirst={row.isFirstInSteps} isLast={row.isLastInSteps}>
          <CodeModeGroupContainer>
            {row.indices.map(partIndex => (
              <MessagePrimitive.PartByIndex key={partIndex} index={partIndex} components={LEAF_PART_COMPONENTS} />
            ))}
          </CodeModeGroupContainer>
        </StepRowFrame>
      );
    case 'step-part':
      return (
        <StepRowFrame isFirst={row.isFirstInSteps} isLast={row.isLastInSteps}>
          <MessagePrimitive.PartByIndex
            index={row.partIndex}
            components={row.isIntermediateText ? INTERMEDIATE_STEP_PART_COMPONENTS : LEAF_PART_COMPONENTS}
          />
        </StepRowFrame>
      );
    case 'body-part':
      return <AssistantBodyPartRow messageId={row.messageId} partIndex={row.partIndex} />;
    case 'assistant-footer':
      return <AssistantFooterRow messageId={row.messageId} />;
  }
}

const ROW_MESSAGE_COMPONENTS = {
  UserMessage: UserMessageContainer,
  UserEditComposer: UserEditComposerContainer,
  AssistantMessage: AssistantRowContent,
};

function getRowKey(row: TrueForgeThreadRow): string {
  return row.key;
}

function ThreadRowItem({
  row,
  onToggleSteps,
}: {
  row: TrueForgeThreadRow;
  onToggleSteps: (stepsKey: string, nextExpanded: boolean) => void;
}) {
  const rowContext = useMemo(() => ({ row, onToggleSteps }), [row, onToggleSteps]);
  const spacingClass = row.isFirstRowOfMessage && row.messageIndex > 0 ? 'mt-4' : undefined;

  return (
    <div className={spacingClass} data-message-id={row.isFirstRowOfMessage ? row.messageId : undefined}>
      <CurrentRowContext.Provider value={rowContext}>
        <ThreadPrimitive.Unstable_MessageById messageId={row.messageId} components={ROW_MESSAGE_COMPONENTS} />
      </CurrentRowContext.Provider>
    </div>
  );
}

/**
 * Renders the thread flattened into virtualized rows (user messages, individual
 * agent steps, assistant body parts, and message footers) so both long sessions
 * and single coding turns with many tool calls stay responsive.
 */
export function ThreadMessageList() {
  const messages = useAuiState(s => s.thread.messages);
  const isSessionReplay = useSessionReplay();
  const approvalFocus = useOptionalApprovalFocus();
  const registerScrollToApproval = approvalFocus?.registerScrollToApproval;
  const listRef = useRef<VirtualListHandle>(null);

  const [expandedOverrides, setExpandedOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [stabilizeRows] = useState(createThreadRowsStabilizer);

  const rows = useMemo(
    () => stabilizeRows(buildThreadRows({ messages, expandedOverrides, isSessionReplay })),
    [messages, expandedOverrides, isSessionReplay, stabilizeRows],
  );

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const pendingApprovalScrollRef = useRef<ApprovalLocation | null>(null);

  const handleToggleSteps = useCallback((stepsKey: string, nextExpanded: boolean) => {
    setExpandedOverrides(prev => {
      if (prev.get(stepsKey) === nextExpanded) return prev;
      const next = new Map(prev);
      next.set(stepsKey, nextExpanded);
      return next;
    });
  }, []);

  useEffect(() => {
    return registerScrollToApproval?.(location => {
      const target = findRowTargetForApproval({
        rows: rowsRef.current,
        messageIndex: location.messageIndex,
        messageId: location.messageId,
        toolCallId: location.toolCallId,
      });
      if (target == null) return;
      if (target.stepsKeyToExpand !== undefined) {
        // Expand the collapsed Agent steps section first; once the step row appears, scroll to it.
        pendingApprovalScrollRef.current = location;
        handleToggleSteps(target.stepsKeyToExpand, true);
        return;
      }
      listRef.current?.scrollToIndex(target.rowIndex, { align: 'center', behavior: 'auto' });
    });
  }, [registerScrollToApproval, handleToggleSteps]);

  useEffect(() => {
    const pending = pendingApprovalScrollRef.current;
    if (pending == null) return;
    const target = findRowTargetForApproval({
      rows,
      messageIndex: pending.messageIndex,
      messageId: pending.messageId,
      toolCallId: pending.toolCallId,
    });
    if (target == null || target.stepsKeyToExpand !== undefined) return;
    pendingApprovalScrollRef.current = null;
    listRef.current?.scrollToIndex(target.rowIndex, { align: 'center', behavior: 'auto' });
  }, [rows]);

  const renderItem = useCallback(
    (row: TrueForgeThreadRow) => <ThreadRowItem row={row} onToggleSteps={handleToggleSteps} />,
    [handleToggleSteps],
  );

  return (
    <ThreadPushArtifactCoverageProvider>
      <VirtualList
        handleRef={listRef}
        items={rows}
        getKey={getRowKey}
        renderItem={renderItem}
        scrollSelector={THREAD_VIEWPORT_SELECTOR}
        estimateSizeRem={ESTIMATED_ROW_HEIGHT_REM}
        overscan={ROW_OVERSCAN}
        pinBottomGuard
      />
    </ThreadPushArtifactCoverageProvider>
  );
}
