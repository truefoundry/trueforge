'use client';

import {
  MessagePartPrimitive,
  MessagePrimitive,
  useAuiState,
  useToolCallElapsed,
  type PartState,
  type ToolCallMessagePartComponent,
  type ToolCallMessagePartProps,
} from '@assistant-ui/react';
import {
  isSandboxExecPolicyTarget,
  useTrueForgeApprovals,
  useTrueForgeRespondToToolApproval,
} from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback, useState } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { useSlot } from '../theme/SlotsProvider.js';
import {
  isCodeModeGroupPart,
  isParallelToolGroupPart,
  parallelGroupKeyForPart,
  readCodeModeParents,
  readParallelToolGroups,
  toolCallGroupKeysForPart,
} from '../utils/parallelToolGroups.js';
import { resolveActivityLabel } from '../utils/resolveActivityLabel.js';
import {
  ASK_USER_TOOL_NAME,
  MCP_META_TOOLS,
  SANDBOX_TOOL_NAMES,
  SUB_AGENT_TOOL_NAME,
  WEB_FETCH_TOOL_NAME,
  WEB_SEARCH_TOOL_NAMES,
  formatDuration,
  getAskUserAnswerResult,
  getJsonDisplayValue,
  getToolResultContent,
  hasPendingToolApproval,
  mcpDisplayName,
  parseAskUserQuestionArgs,
  parseMcpToolArgs,
  parseSandboxArgs,
  parseSandboxResult,
  parseWebSearchSummary,
  resolveSubAgentMeta,
  toStatus,
  toolResultIndicatesError,
} from '../utils/toolCallParsing.js';
import { useRegisterApprovalExpand } from './approvalFocus.js';
import { AssistantLeafPartContainer } from './AssistantLeafPartContainer.js';
import { CodeModeGroupContainer } from './CodeModeGroupContainer.js';
import { NestedApprovalBridgeContext, useNestedApprovalBridge } from './nestedApprovalBridge.js';
import { SandboxToolCallContainer } from './SandboxToolCallContainer.js';
import { useSessionReplay } from './sessionReplayContext.js';
import { ToolApprovalContainer } from './ToolApprovalContainer.js';
import { ToolCallContentBlockContainer } from './ToolCallContentBlockContainer.js';
import { ToolGroupContainer } from './ToolGroupContainer.js';

function NestedSubAgentAssistantMessage() {
  const AssistantMessageBubble = useSlot('AssistantMessageBubble');
  const StepTreeItem = useSlot('StepTreeItem');
  const parts = useAuiState(s => s.message.parts);
  const parallelToolGroups = useAuiState(s => readParallelToolGroups(s.message.metadata.custom));
  const codeModeParents = useAuiState(s => readCodeModeParents(s.message.metadata.custom));

  // Sub-agent messages have no outer "agent steps" group, so only parallel tool calls and the calls a sandbox
  // script made are grouped here; every other part renders on its own.
  const groupBy = (part: PartState): readonly `group-${string}`[] | null => {
    const keys = toolCallGroupKeysForPart({ part, parts, parallelToolGroups, codeModeParents });
    return keys.length > 0 ? keys : null;
  };

  return (
    <div className="mb-3 min-w-0">
      <MessagePrimitive.Root data-role="assistant">
        <AssistantMessageBubble>
          <div className="flex min-w-0 flex-col" data-slot="step-tree">
            <MessagePrimitive.GroupedParts groupBy={groupBy} indicator="never">
              {({ part, children }) => {
                if (isParallelToolGroupPart(part)) {
                  return (
                    <StepTreeItem>
                      <ToolGroupContainer group={part}>{children}</ToolGroupContainer>
                    </StepTreeItem>
                  );
                }
                if (isCodeModeGroupPart(part)) {
                  const codeModeGroup = <CodeModeGroupContainer>{children}</CodeModeGroupContainer>;
                  // Inside a parallel group the group's own tree already gives this row its branch.
                  const execPart = parts[part.indices[0] ?? -1];
                  const isInParallelGroup =
                    execPart != null &&
                    parallelGroupKeyForPart({ part: execPart, parts, parallelToolGroups, codeModeParents }) != null;
                  return isInParallelGroup ? codeModeGroup : <StepTreeItem>{codeModeGroup}</StepTreeItem>;
                }
                if (
                  part.type === 'text' ||
                  part.type === 'reasoning' ||
                  part.type === 'tool-call' ||
                  part.type === 'image' ||
                  part.type === 'data'
                ) {
                  const leaf = <AssistantLeafPartContainer part={part} />;
                  // Calls inside a parallel or Code Mode group already get a branch from the group's own tree, so
                  // only top-level steps are wrapped here; wrapping both would draw a double connector.
                  if (toolCallGroupKeysForPart({ part, parts, parallelToolGroups, codeModeParents }).length > 0) {
                    return leaf;
                  }
                  // Tool calls and compaction are steps and get a branch; text, reasoning prose and images are
                  // plain content, so they only carry the line through when a later step follows.
                  const isStep = part.type === 'tool-call' || part.type === 'data';
                  return <StepTreeItem branch={isStep}>{leaf}</StepTreeItem>;
                }
                return null;
              }}
            </MessagePrimitive.GroupedParts>
          </div>
        </AssistantMessageBubble>
      </MessagePrimitive.Root>
    </div>
  );
}

function ToolApprovalSlot({ part }: { part: ToolCallMessagePartProps }) {
  const isNestedReadonly = useNestedApprovalBridge();
  const respondToApproval = useTrueForgeRespondToToolApproval();
  const { pending: pendingApprovals } = useTrueForgeApprovals();
  // Fire here (not the bar atom) so nested + optionId/approved mapping stay correct.
  const track = useTrackAnalytics();
  const approval = part.approval;
  if (approval == null) return null;
  const pendingApproval = pendingApprovals.find(pending => pending.approvalId === approval.id);
  const supportsSessionPolicy = pendingApproval?.policyTarget != null;
  const isExecApproval = isSandboxExecPolicyTarget(pendingApproval?.policyTarget);

  const onRespond = async (response: Parameters<typeof respondToApproval>[0]) => {
    track(AnalyticsEvents.Tool.APPROVAL_RESOLVED, {
      tool_name: part.toolName,
      option_id: response.optionId ?? (response.approved ? '__allow' : '__deny'),
      approved: response.approved,
      has_reason: response.reason != null && response.reason.trim().length > 0,
      nested: isNestedReadonly,
    });
    await respondToApproval({
      ...response,
      approvalId: approval.id,
    });
  };

  return (
    <ToolApprovalContainer
      approvalId={approval.id}
      toolName={part.toolName}
      argsText={part.argsText}
      supportsSessionPolicy={supportsSessionPolicy}
      isExecApproval={isExecApproval}
      expiresAt={pendingApproval?.expiresAt}
      onRespond={onRespond}
    />
  );
}

function RequestResponseSlots({
  request,
  response,
}: {
  request: { value: string; isJson: boolean };
  response: { data: string; isJson: boolean };
}) {
  return {
    requestSlot: request.value ? (
      <ToolCallContentBlockContainer
        title="Request"
        content={request.value}
        isJson={request.isJson}
        maxHeight="10.5rem"
      />
    ) : response.data ? (
      <ToolCallContentBlockContainer title="Request" content="{}" isJson maxHeight="10.5rem" />
    ) : undefined,
    responseSlot: response.data ? (
      <ToolCallContentBlockContainer title="Response" content={response.data} isJson={response.isJson} resizable />
    ) : undefined,
  };
}

export const ToolCallContainer: ToolCallMessagePartComponent = part => {
  const ToolCallCard = useSlot('ToolCallCard');
  const SubAgentCard = useSlot('SubAgentCard');
  const AskUserPrompt = useSlot('AskUserPrompt');
  const isSessionReplay = useSessionReplay();
  const elapsedMs = useToolCallElapsed();
  const isRequiresAction = part.status?.type === 'requires-action';
  const isSubAgent = part.toolName === SUB_AGENT_TOOL_NAME;
  const isSandbox = SANDBOX_TOOL_NAMES.has(part.toolName);
  const [expanded, setExpanded] = useState(isRequiresAction);
  const [prevRequiresAction, setPrevRequiresAction] = useState(isRequiresAction);
  if (isRequiresAction !== prevRequiresAction) {
    setPrevRequiresAction(isRequiresAction);
    if (isRequiresAction) setExpanded(true);
  }

  const showApproval = isRequiresAction && hasPendingToolApproval(part.approval);

  const durationText = elapsedMs === undefined ? undefined : formatDuration(elapsedMs);
  const status = part.isError === true || toolResultIndicatesError(part.result) ? 'error' : toStatus(part.status?.type);
  const onToggle = () => setExpanded(prev => !prev);
  const expandSubAgent = useCallback(() => setExpanded(true), []);
  useRegisterApprovalExpand(isSubAgent ? part.toolCallId : '', expandSubAgent);

  if (part.toolName === ASK_USER_TOOL_NAME) {
    const { question, options = [] } = parseAskUserQuestionArgs(part.argsText);
    const answer = getAskUserAnswerResult(part.result);

    if (answer != null) {
      const isCustom = options.length > 0 && !options.includes(answer);
      return (
        <AskUserPrompt
          questions={[]}
          answeredQuestions={[
            {
              id: part.toolCallId,
              question: question ?? 'Question',
              options,
              answer,
              isCustom,
            },
          ]}
          onSubmit={() => {}}
          readOnly
          className="mb-2"
        />
      );
    }

    // Live chat: hide until answered. Streaming parts have no interrupt yet;
    // paused ones are owned by AskUserContainer in the composer.
    if (!isSessionReplay) {
      return null;
    }

    const unhandledQuestion = {
      id: part.toolCallId,
      question: question ?? 'Question',
      options,
    };
    return (
      <AskUserPrompt
        questions={[unhandledQuestion]}
        currentQuestion={unhandledQuestion}
        currentAnswer={{ radioValue: '', custom: '' }}
        onSubmit={() => {}}
        readOnly
      />
    );
  }

  if (isSubAgent) {
    const { agentName, instruction, stepCount } = resolveSubAgentMeta(part);

    return (
      <div data-slot="tool-call-card" data-variant="sub-agent" className="w-full">
        <SubAgentCard
          status={status}
          expanded={expanded}
          onToggle={onToggle}
          durationText={durationText}
          activityText={resolveActivityLabel(part.messages?.[part.messages.length - 1]?.content ?? [])}
          agentName={agentName}
          instruction={instruction}
          stepCount={stepCount}
        >
          <NestedApprovalBridgeContext.Provider value={true}>
            <MessagePartPrimitive.Messages
              components={{
                AssistantMessage: NestedSubAgentAssistantMessage,
                UserMessage: () => null,
              }}
            />
          </NestedApprovalBridgeContext.Provider>
        </SubAgentCard>
      </div>
    );
  }

  const resultString =
    part.result === undefined
      ? undefined
      : typeof part.result === 'string'
        ? part.result
        : JSON.stringify(part.result, null, 2);

  if (isSandbox) {
    const { command, intent, argsJson } = parseSandboxArgs(part.argsText);
    const { exitCode, resultText, resultJson } = parseSandboxResult(resultString);
    // A live message keeps the time its model request began, so any live time would also count the
    // model's writing time. Saved messages are stamped after that, so only replay shows a time.
    // A denied call never ran, so it has no time to show.
    const showDuration = isSessionReplay && status !== 'running' && part.approval?.approved !== false;
    return (
      <SandboxToolCallContainer
        name={part.toolName}
        intent={intent}
        status={status}
        expanded={expanded}
        onToggle={onToggle}
        durationText={showDuration ? durationText : undefined}
        command={command}
        exitCode={exitCode}
        argsJson={argsJson}
        resultText={resultText}
        resultJson={resultJson}
        approvalSlot={showApproval ? <ToolApprovalSlot part={part} /> : undefined}
        approvalId={showApproval ? part.approval?.id : undefined}
      />
    );
  }

  if (WEB_SEARCH_TOOL_NAMES.has(part.toolName)) {
    const summary = parseWebSearchSummary({ toolName: part.toolName, argsText: part.argsText });
    // Fall through to the generic ToolCallCard when args cannot be parsed or carry no summary yet.
    if (summary != null) {
      const argsDisplay = getJsonDisplayValue(part.argsText);
      const resultDisplay = getToolResultContent(part.result);
      const slots = RequestResponseSlots({
        request: argsDisplay,
        response: resultDisplay,
      });
      // Live timestamps start at the model request, so only replay shows the saved call duration.
      const showDuration = isSessionReplay && status !== 'running' && part.approval?.approved !== false;

      return (
        <ToolCallCard
          toolName={summary}
          icon="searchGlobe"
          iconVariant="primary"
          expanded={expanded}
          onToggle={onToggle}
          status={status}
          awaiting={status === 'running'}
          awaitingText={part.toolName === WEB_FETCH_TOOL_NAME ? 'Fetching…' : 'Searching…'}
          finishedText={showDuration ? durationText : undefined}
          showResponseLine={status !== 'running' && resultDisplay.data !== undefined}
          {...slots}
          approvalSlot={showApproval ? <ToolApprovalSlot part={part} /> : undefined}
          approvalId={showApproval ? part.approval?.id : undefined}
        />
      );
    }
  }

  if (MCP_META_TOOLS.has(part.toolName)) {
    const { mcpServer, innerToolName, input } = parseMcpToolArgs(part.argsText);
    const argsDisplay = getJsonDisplayValue(part.argsText);
    const resultDisplay = getToolResultContent(part.result);

    if (part.toolName === 'list_tools' && mcpServer) {
      const slots = RequestResponseSlots({
        request: argsDisplay,
        response: resultDisplay,
      });
      return (
        <ToolCallCard
          toolName={`Listing tools · ${mcpServer}`}
          icon="mcp-server"
          expanded={expanded}
          onToggle={onToggle}
          status={status}
          awaiting={status === 'running'}
          awaitingText={durationText ?? 'Awaiting Response…'}
          showResponseLine={status !== 'running' && !!resultDisplay.data}
          mcpServerName={mcpServer}
          {...slots}
          approvalSlot={showApproval ? <ToolApprovalSlot part={part} /> : undefined}
          approvalId={showApproval ? part.approval?.id : undefined}
        />
      );
    }

    const inputDisplay = input !== undefined ? getJsonDisplayValue(JSON.stringify(input, null, 2)) : argsDisplay;
    const slots = RequestResponseSlots({
      request: inputDisplay,
      response: resultDisplay,
    });

    return (
      <ToolCallCard
        toolName={mcpDisplayName(part.toolName, mcpServer, innerToolName)}
        icon="mcp-server"
        expanded={expanded}
        onToggle={onToggle}
        status={status}
        awaiting={status === 'running'}
        awaitingText={durationText ?? 'Awaiting Response…'}
        showResponseLine={status !== 'running' && resultDisplay.data !== undefined}
        mcpServerName={mcpServer}
        {...slots}
        approvalSlot={showApproval ? <ToolApprovalSlot part={part} /> : undefined}
        approvalId={showApproval ? part.approval?.id : undefined}
      />
    );
  }

  const argsDisplay = getJsonDisplayValue(part.argsText);
  const resultDisplay = getToolResultContent(part.result);
  const slots = RequestResponseSlots({
    request: argsDisplay,
    response: resultDisplay,
  });

  return (
    <ToolCallCard
      toolName={part.toolName}
      expanded={expanded}
      onToggle={onToggle}
      status={status}
      awaiting={status === 'running'}
      awaitingText={durationText ?? 'Awaiting Response…'}
      showResponseLine={status !== 'running' && resultDisplay.data !== undefined}
      {...slots}
      approvalSlot={showApproval ? <ToolApprovalSlot part={part} /> : undefined}
      approvalId={showApproval ? part.approval?.id : undefined}
    />
  );
};
