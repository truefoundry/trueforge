import type { ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat';
import type { Logger } from 'winston';
import type { AgentCapability, CapabilityState } from '../capabilities/AgentCapability';
import type {
  AgentContextProcessorOutput,
  AgentThreadContext,
  AgentThreadExecutionContext,
  PostToolCallAgentContextProcessor,
  PreLLMAgentContextProcessor,
  PreLLMEphemeralAgentContextProcessor,
  PreModelSwitchContextProcessor,
  PreSendContextProcessor,
} from '../capabilities/AgentContextProcessor';
import { ARTIFACTS_SERVER_ID } from '../capabilities/builtins/Artifacts';
import { SUB_AGENT_IDENTITY } from '../capabilities/builtins/DynamicSubAgents';
import type { ToolResponseProcessor } from '../capabilities/ToolResponseProcessor';
import { AgentHarnessError, InvalidAgentSendInputError, ModelProviderError } from '../errors';
import type { RegisteredPassthroughEvent } from '../events/PassthroughEvents';
import {
  EventType,
  newEventId,
  type AgentInfo,
  type AgentOutputEvent,
  type AgentParent,
  type ExecApprovalEvent,
  type MCPInitializeEvent,
  type MCPServerInitInfo,
  type ModelMessageDeltaEvent,
  type ModelMessageEvent,
  type ModelMessageUsage,
  type ModelSnapshot,
  type SandboxCreatedEvent,
  type ThreadContextCompactionFinishedEvent,
  type ThreadContextCompactionStartedEvent,
  type ThreadOverwriteContextEvent,
  type ToolApprovalPolicy,
  type ToolApprovalRequiredEvent,
  type ToolResponseEvent,
  type ToolResponseRequiredEvent,
  type UserMCPAuthContinueEvent,
  type UserToolApprovalEvent,
  type UserToolApprovalMessage,
  type UserToolResponseEvent,
  type UserToolResponseMessage,
} from '../events/schema';
import type { ExecApprovalGate, ExecVerdict } from '../execApproval/ExecApprovalGate';
import { InstructionBuilder, ROOT_AGENT_IDENTITY } from '../InstructionBuilder';
import type { LLMCreateParamsStreaming } from '../llm/ILLM';
import {
  type CompletionUsage,
  type ExtendedChatCompletionChunk,
  type ExtendedDeltaToolCall,
  type FinishReason,
  type InternalEnrichedAssistantMessage,
  type InternalEnrichedToolCall,
  type LLMToolMessage,
  type LLMUserMessage,
  type RawAssistantMessage,
} from '../llm/LLMTypes';
import { ModelSchema, type Model } from '../llm/model';
import { toOpenAIResponseFormat } from '../llm/responseFormat';
import { toOpenAIChatMessage } from '../llm/toOpenAIChatMessage';
import { estimateTokensForString, resolveMaxOutputTokens } from '../llm/usage';
import { convertMCPServersToTools, type ConvertToolsResult, type MappedMCPTool } from '../mcp/convertMCPServers';
import { executeToolCalls } from '../mcp/executeToolCalls';
import type { IToolSet, MCPAuthRequired } from '../mcp/IMCPServer';
import { ToolSet } from '../mcp/ToolSet';
import { elapsedSeconds, getOperationMetrics, type LlmRequestOutcome } from '../observability/operationMetrics';
import {
  isSandboxExecToolCall,
  SANDBOX_EXEC_TOOL_NAME,
  type HarnessSandbox,
  type SandboxInfo,
} from '../sandbox/Sandbox';
import type { AgentTracing } from '../tracing/AgentTracing';
import { describeUnknownError, extractErrorLogFields, isReportableError } from '../util/errorLogFields';
import type { AgentDefinition } from './AgentDefinition';
import { modelSnapshotFromAgent, type AgentModel } from './AgentModel';
import type {
  AgentThreadConstructorInput,
  AgentThreadRuntimeSendBatch,
  AgentThreadSnapshot,
  ModelResolution,
} from './AgentThread.types';
import {
  InternalEventType,
  type AgentThreadAppendContext,
  type AgentThreadEvent,
  type ApplyUserEventsOutput,
  type ContextMessage,
  type InternalCapabilityStateEvent,
  type InternalChildThreadDoneEvent,
  type InternalMCPAuthRequiredEvent,
  type InternalThreadDoneEvent,
  type SubAgentCompletion,
  type ThreadContextAppend,
} from './AgentThread.types';
import {
  currentContextUsageFromCompletion,
  getEmptyCurrentContextUsage,
  mergeCurrentContextUsage,
  type CurrentContextUsage,
} from './contextUsage';
import {
  assistantMessageContentToStringForSubAgent,
  estimateTokensForContextMessages,
  INTERNAL_SYSTEM_PROMPT,
  isApprovalDecisionEvent,
  isClientSideToolResponseEvent,
  isLLMContextMessage,
  isLLMToolMessage,
  isMCPAuthContinueEvent,
  isUserMessage,
  makeUnknownToolInfo,
  scanApprovalDecisions,
  toEnrichedToolCall,
  toToolCallInfo,
} from './contextUtils';
import { CALL_TOOL_NAME, DeferredTool } from './DeferredTool';
import { finishReasonErrorMessage } from './finishReasonError';
import { createEmptyAgentThreadMetrics, updateMetricsFromUsage, type AgentThreadMetrics } from './metrics';
import { getClosableOpenToolCallIds, OpenToolCallCloser } from './OpenToolCallCloser';
import { isEmptyMessageContent, processAgentUserInput, type UserMessage } from './UserInputMessage';

const DEFAULT_ITERATION_LIMIT = 25;

type AgentThreadState = 'llm-call-required' | 'tool-response-required' | 'user-input-required';

type StepOutcome = 'exit' | 'continue';

const VALID_TRANSITIONS: Record<AgentThreadState, AgentThreadState[]> = {
  'llm-call-required': ['tool-response-required', 'user-input-required'],
  'tool-response-required': ['llm-call-required'],
  // user-input-required transitions to:
  //   tool-response-required — after approval decisions are appended (approval flow)
  //   llm-call-required     — after client-side tool responses resolve tool calls directly
  'user-input-required': ['tool-response-required', 'llm-call-required'],
};

function assertValidTransition(from: AgentThreadState, to: AgentThreadState): void {
  if (!VALID_TRANSITIONS[from].includes(to)) {
    throw new Error(`Invalid state transition: ${from} → ${to}`);
  }
}

function deriveAgentThreadState(context: ContextMessage[]): AgentThreadState {
  const openToolCallIds = getOpenToolCallIds(context);
  const approvalDecisions = scanApprovalDecisions(context);
  if (openToolCallIds.size === 0) {
    return 'llm-call-required';
  }

  const assistant = lastAssistantInContext(context);
  const hasPendingApproval = assistant?.tool_calls?.some(
    tc => openToolCallIds.has(tc.id) && tc.tool_info.is_approval_required === true && !approvalDecisions.has(tc.id),
  );
  const hasPendingClientSideTool = assistant?.tool_calls?.some(
    tc => openToolCallIds.has(tc.id) && tc.tool_info.is_client_side === true,
  );
  return hasPendingApproval || hasPendingClientSideTool ? 'user-input-required' : 'tool-response-required';
}

function hasToolCalls(message: InternalEnrichedAssistantMessage): boolean {
  return Boolean(message.tool_calls && message.tool_calls.length > 0);
}

// Tool call ids issued by the last assistant message that have no matching
// tool response after it. Walks the context tail-first and stops at the last
// assistant message — under the invariant that older assistant tool_calls are
// already resolved, only the last assistant message can have open ids.
function getOpenToolCallIds(context: ContextMessage[]): Set<string> {
  const resolvedToolCallIds = new Set<string>();
  const openToolCallIds = new Set<string>();
  for (let i = context.length - 1; i >= 0; i--) {
    const msg = context[i];
    if (msg === undefined) {
      continue;
    }
    if (!isLLMContextMessage(msg)) {
      continue;
    }
    if (msg.role === 'tool') {
      resolvedToolCallIds.add(msg.tool_call_id);
      continue;
    }
    if (msg.role === 'assistant') {
      for (const tc of msg.tool_calls ?? []) {
        openToolCallIds.add(tc.id);
      }
      for (const id of resolvedToolCallIds) {
        openToolCallIds.delete(id);
      }
      break;
    }
  }
  return openToolCallIds;
}

function lastAssistantInContext(context: ContextMessage[]): InternalEnrichedAssistantMessage | undefined {
  return context.findLast(
    (msg): msg is InternalEnrichedAssistantMessage => isLLMContextMessage(msg) && msg.role === 'assistant',
  );
}

// Open tool calls that block a new user message: the open set minus those OpenToolCallCloser will
// auto-close during preSend. Lets a user message resume a thread whose only open calls are dangling
// regular tool calls (which the closer repairs), while still blocking on approval/client-side/
// sub-agent calls that genuinely need resolution. Takes the already-computed open set; copies it
// since it mutates (deletes) the closable ids.
function getUnclosableOpenToolCallIds(context: ContextMessage[], openToolCallIds: Set<string>): Set<string> {
  const blockingOpenToolCallIds = new Set(openToolCallIds);
  for (const id of getClosableOpenToolCallIds(context)) {
    blockingOpenToolCallIds.delete(id);
  }
  return blockingOpenToolCallIds;
}

function buildMCPInitializeEvent(initInfo: MCPServerInitInfo[], threadId: string): MCPInitializeEvent {
  return {
    type: EventType.MCP_INITIALIZE,
    id: newEventId(),
    created_at: new Date().toISOString(),
    thread_id: threadId,
    mcp_servers: initInfo,
  };
}

function buildMCPAuthRequiredEvent(
  authRequirementInfo: MCPAuthRequired[],
  threadId: string,
): InternalMCPAuthRequiredEvent {
  return {
    type: InternalEventType.MCP_AUTH_REQUIRED,
    id: newEventId(),
    created_at: new Date().toISOString(),
    mcp_servers: authRequirementInfo.flatMap(or => or.servers),
    thread_id: threadId,
  };
}

function buildSandboxCreatedEvent(info: SandboxInfo): SandboxCreatedEvent {
  return {
    type: EventType.SANDBOX_CREATED,
    id: newEventId(),
    created_at: new Date().toISOString(),
    ...info,
    thread_id: null,
  };
}

/** Reasoning content is display-only; omit from context so LLM replay uses thinking_blocks alone. */
function toContextAssistantMessage(
  assistantMessage: InternalEnrichedAssistantMessage,
): InternalEnrichedAssistantMessage {
  const { reasoning_content, ...forContext } = assistantMessage;
  void reasoning_content;
  return forContext;
}

function toEventModel(model: AgentModel): Model {
  const params = model.params;
  return ModelSchema.parse({
    name: model.name,
    ...(params && Object.keys(params).length > 0 ? { params } : {}),
  });
}

function buildModelMessageEvent({
  assistantMessage,
  threadId,
  finishReason,
  usage,
  id,
  model,
}: {
  assistantMessage: InternalEnrichedAssistantMessage;
  threadId: string;
  finishReason: FinishReason | null;
  usage: ModelMessageUsage | undefined;
  id: string;
  model: Model;
}): ModelMessageEvent {
  // `thinking_blocks` / `source` stay on the context message for replay; strip them from the client event.
  // `reasoning_content` stays on the event for UI replay (exact streamed concat).
  const { role, tool_calls, thinking_blocks, source, content, ...rest } = assistantMessage;
  void role;
  void thinking_blocks;
  void source;
  const event: ModelMessageEvent = {
    ...rest,
    // Tool-only completions store content: null on context (OpenAI replay) but the
    // SSE placeholder omits the field. Drop null/empty here so listTurnEvents JSON
    // matches a folded stream.
    ...(content && { content }),
    tool_calls: tool_calls?.map(toEnrichedToolCall),
    type: EventType.MODEL_MESSAGE,
    id,
    created_at: new Date().toISOString(),
    thread_id: threadId,
    finish_reason: finishReason,
    ...(usage && { usage }),
    model,
  };
  return event;
}

function validateUserMessage(
  message: { content: UserMessage['content'] },
  blockingOpenToolCallIds: Set<string>,
  index: number,
): void {
  if (isEmptyMessageContent(message.content)) {
    throw new InvalidAgentSendInputError(`messages[${String(index)}] user message has empty content`);
  }
  if (blockingOpenToolCallIds.size > 0) {
    throw new InvalidAgentSendInputError('user message cannot be sent while approvals or questions are pending');
  }
}

function validateToolMessage(
  message: LLMToolMessage | UserToolResponseMessage,
  openToolCallIds: Set<string>,
  index: number,
): void {
  if (!openToolCallIds.has(message.tool_call_id)) {
    throw new InvalidAgentSendInputError(
      `messages[${String(index)}] no open tool call for tool_call_id '${message.tool_call_id}'`,
    );
  }
}

function validateApprovalMessage(
  message: UserToolApprovalMessage,
  pendingApprovalIds: Set<string>,
  index: number,
): void {
  if (!pendingApprovalIds.has(message.tool_call_id)) {
    throw new InvalidAgentSendInputError(
      `messages[${String(index)}] no pending approval for tool_call_id '${message.tool_call_id}'`,
    );
  }
}

function getPendingApprovalToolCalls(context: ContextMessage[]): InternalEnrichedToolCall[] {
  const openToolCallIds = getOpenToolCallIds(context);
  const approvalDecisions = scanApprovalDecisions(context);
  const assistant = lastAssistantInContext(context);
  return (assistant?.tool_calls ?? []).filter(
    tc => openToolCallIds.has(tc.id) && tc.tool_info.is_approval_required === true && !approvalDecisions.has(tc.id),
  );
}

function getPendingClientSideToolCalls(context: ContextMessage[]): InternalEnrichedToolCall[] {
  const openToolCallIds = getOpenToolCallIds(context);
  const assistant = lastAssistantInContext(context);
  return (assistant?.tool_calls ?? []).filter(tc => openToolCallIds.has(tc.id) && tc.tool_info.is_client_side === true);
}

async function buildModelMessageDeltaEvent({
  chunk,
  threadId,
  toolMapping,
  usage,
  id,
  logger,
}: {
  chunk: ExtendedChatCompletionChunk;
  threadId: string;
  toolMapping: Map<string, MappedMCPTool>;
  usage: ModelMessageUsage | undefined;
  id: string;
  logger: Logger;
}): Promise<ModelMessageDeltaEvent | undefined> {
  const choice = chunk.choices[0];
  const delta = choice?.delta;
  const finishReason = choice?.finish_reason;

  if (!delta || (Object.keys(delta).length === 0 && !finishReason && !usage)) {
    return;
  }

  // Drop empty deltas that carry no displayable or actionable data
  if (!delta.tool_calls?.length && !delta.content && !delta.reasoning_content && !finishReason && !usage) {
    return;
  }

  const toolCalls = delta.tool_calls ?? [];
  for (const toolCall of toolCalls) {
    if (toolCall.function?.name) {
      const toolInfo = toolMapping.get(toolCall.function.name);
      if (!toolInfo) {
        logger.warn(`LLM called unknown tool: Tool ${toolCall.function.name} not found in tool mapping.`);
        toolCall.tool_info = toToolCallInfo(makeUnknownToolInfo(toolCall.function.name));
        continue;
      }
      toolCall.tool_info = toToolCallInfo(
        await toolInfo.toolSet.toolCallInfo({ name: toolInfo.originalToolName }, false /* resolveUnderlyingTool */),
      );
    }
  }

  // Strip legacy `function_call` and replay-only `thinking_blocks` so neither reaches the client or delta stream.
  const { role, function_call, thinking_blocks, ...deltaWithoutRole } = delta;
  void role;
  void function_call;
  void thinking_blocks;
  return {
    ...deltaWithoutRole,
    type: EventType.MODEL_MESSAGE_DELTA,
    id,
    thread_id: threadId,
    ...(finishReason && { finish_reason: finishReason }),
    ...(usage && { usage }),
  };
}

async function enrichAssistantMessage({
  assistantMessage,
  toolMapping,
  resolveUnderlyingTool,
}: {
  assistantMessage: RawAssistantMessage;
  toolMapping: Map<string, MappedMCPTool>;
  resolveUnderlyingTool: boolean;
}): Promise<InternalEnrichedAssistantMessage> {
  // Omit tool_calls when empty; OpenAI rejects `tool_calls: []` on replay.
  if (!assistantMessage.tool_calls?.length) {
    const { tool_calls, ...rest } = assistantMessage;
    void tool_calls;
    return rest;
  }

  // Sequential loop instead of Promise.all: the first call populates the MCP server's tool cache
  // (via listTools), making subsequent calls instant cache hits.
  // No race conditions either way but parallelism buys nothing here.
  const enrichedToolCalls = [];
  for (const toolCall of assistantMessage.tool_calls) {
    const toolInfo = toolMapping.get(toolCall.function.name);
    if (!toolInfo) {
      enrichedToolCalls.push({ ...toolCall, tool_info: makeUnknownToolInfo(toolCall.function.name) });
      continue;
    }
    const tool_info = await toolInfo.toolSet.toolCallInfo(
      {
        name: toolInfo.originalToolName,
        ...(resolveUnderlyingTool ? { arguments: tryParseToolArgs(toolCall.function.arguments) } : {}),
      },
      resolveUnderlyingTool,
    );
    enrichedToolCalls.push({ ...toolCall, tool_info });
  }
  return { ...assistantMessage, tool_calls: enrichedToolCalls };
}

// A tool call as assembled so far from its stream fragments.
interface StreamedToolCall {
  id: string;
  name: string;
  arguments: string;
}

function appendStreamedToolCallFragment({
  streamedToolCalls,
  fragment,
}: {
  streamedToolCalls: Map<number, StreamedToolCall>;
  fragment: ExtendedDeltaToolCall;
}): void {
  const streamed = streamedToolCalls.get(fragment.index) ?? { id: '', name: '', arguments: '' };
  streamedToolCalls.set(fragment.index, {
    id: fragment.id ?? streamed.id,
    name: fragment.function?.name ?? streamed.name,
    arguments: streamed.arguments + (fragment.function?.arguments ?? ''),
  });
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Args are only used by DeferredTool to delegate to the underlying server.
// Defensive parse — hallucinated JSON shouldn't crash assistant-message construction.
function tryParseToolArgs(args: string | undefined): Record<string, unknown> {
  if (!args) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(args);
    return isJsonObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// State-sync contract: in-memory state must stay consistent with what the consumer
// def foo():
//   for x in range(1, 10):
//   yield x
//   # This cannot raise exception
//   # This does not execute if update_redis fails.
//   update_local_context(x)
// for x in foo():
// # This can raise exception.
// update_redis(x)

export class AgentThread {
  readonly threadId: string;
  readonly parent?: AgentParent | undefined;
  readonly definition: AgentDefinition;
  /** Undefined until the thread first runs and resolves it. */
  private resolved: ModelResolution | undefined = undefined;
  private readonly modelResolver: AgentThreadConstructorInput['resolveModel'];
  /** Model this thread last ran on. Null when it has not run before. */
  private readonly lastUsedModel: ModelSnapshot | null;
  private readonly lastUsedModelResolver: AgentThreadConstructorInput['resolveLastUsedModel'];
  readonly agentInfo?: AgentInfo | undefined;
  private readonly title: string;

  private context: ContextMessage[];
  private currentContextUsage: CurrentContextUsage;
  private preSendContextProcessors: PreSendContextProcessor[];
  private preLLMContextProcessors: PreLLMAgentContextProcessor[];
  private preModelSwitchContextProcessors: PreModelSwitchContextProcessor[];
  private preEphemeralLLMContextProcessors: PreLLMEphemeralAgentContextProcessor[];
  private postToolCallContextProcessor: PostToolCallAgentContextProcessor[];

  private instruction: string | undefined;
  private toolResponseProcessors: ToolResponseProcessor[];
  private instructionBuilders: readonly ((builder: InstructionBuilder) => void)[];
  private systemToolSets: readonly IToolSet[];
  private deferredTool?: DeferredTool | undefined;
  private convertedTools: ConvertToolsResult | undefined;
  private pendingSandboxCreatedEvents: SandboxCreatedEvent[] = [];
  private sandbox?: HarnessSandbox | undefined;
  private readonly execApprovalGate: ExecApprovalGate | undefined;
  private readonly tracing: AgentTracing;
  private readonly logger: Logger;

  private metrics: AgentThreadMetrics = createEmptyAgentThreadMetrics();
  /** Loop limit since the last resume. Reset when the turn pauses. */
  private iterations = 0;
  private tfyManagedServerNames = new Set<string>();

  private contextBusy = false;
  private currentState: AgentThreadState | null = null;
  private preComputedCompletion?: SubAgentCompletion | undefined;
  private pendingMCPAuth = false;
  /** Mirrored capability KV — source for toSnapshot().capability_state. */
  private capabilityState: CapabilityState = {};
  private readonly capabilityStateKeys: ReadonlySet<string>;

  constructor(input: AgentThreadConstructorInput) {
    this.tracing = input.tracing;
    this.logger = input.logger.child({ module: 'AgentThread' });
    this.threadId = input.threadId;
    this.definition = input.definition;
    this.modelResolver = input.resolveModel;
    this.lastUsedModel = input.lastUsedModel;
    this.lastUsedModelResolver = input.resolveLastUsedModel;
    this.context = input.context ? [...input.context] : [];
    this.title = input.title;
    this.parent = input.parent;
    this.currentContextUsage = input.currentContextUsage ?? getEmptyCurrentContextUsage();
    this.agentInfo = input.agentInfo;
    this.preComputedCompletion = input.preComputedCompletion;
    this.pendingMCPAuth = input.pendingMCPAuth ?? false;
    this.sandbox = input.sandbox;
    this.execApprovalGate = input.execApprovalGate;

    const capabilities = input.capabilities ?? [];
    this.systemToolSets = capabilities.flatMap(c => c.systemToolSets ?? []);
    this.preLLMContextProcessors = capabilities.flatMap(c => c.preLLMProcessors ?? []);
    this.preModelSwitchContextProcessors = capabilities.flatMap(c => c.preModelSwitchProcessors ?? []);
    this.preEphemeralLLMContextProcessors = capabilities.flatMap(c => c.preLLMEphemeralProcessors ?? []);
    this.postToolCallContextProcessor = capabilities.flatMap(c => c.postToolCallProcessors ?? []);
    this.toolResponseProcessors = capabilities.flatMap(c => c.toolResponseProcessors ?? []);
    this.instructionBuilders = capabilities.flatMap(c => c.instructionBuilders ?? []);
    const capabilityPreSend = capabilities.flatMap(c => c.preSendProcessors ?? []);
    // OpenToolCallCloser is fixed core before contributed preSend processors.
    this.preSendContextProcessors = [new OpenToolCallCloser(), ...capabilityPreSend];

    assertUniqueStateKeys(capabilities);
    const claimed = claimCapabilityState(capabilities, input.capabilityState, this.logger);
    this.capabilityState = claimed;
    this.capabilityStateKeys = new Set(
      capabilities.map(c => c.state?.key).filter((k): k is string => typeof k === 'string'),
    );
    for (const capability of capabilities) {
      if (!capability.state) {
        continue;
      }
      const value = claimed[capability.state.key];
      if (value !== undefined) {
        capability.state.load(value);
      }
    }

    // Preloaded builtins (current time, sub-agents, and so on) are already on the tool list.
    // Meta tools: deferred servers, or Code Mode with user MCP servers (not builtins alone).
    const userToolSets = this.definition.toolSets ?? [];
    const toolSets = [...this.systemToolSets, ...userToolSets];
    if (toolSets.some(s => !s.preload) || (this.sandbox && userToolSets.length > 0)) {
      this.deferredTool = new DeferredTool(toolSets, {
        tracing: this.tracing,
        logger: input.logger,
      });
    }

    this.instruction = this.buildInstruction(this.definition.instruction);
  }

  private buildInstruction(userInstruction?: string): string {
    const identity = this.parent ? SUB_AGENT_IDENTITY : ROOT_AGENT_IDENTITY;
    const builder = InstructionBuilder.createSystemPrompt(identity);
    const capabilities = builder.beginSection('agent-capabilities');
    capabilities.addSection('internal-messages', INTERNAL_SYSTEM_PROMPT);

    if (this.sandbox) {
      this.sandbox.buildInstruction(capabilities);
    }
    if (this.deferredTool) {
      this.deferredTool.buildInstruction(capabilities);
    }
    for (const build of this.instructionBuilders) {
      build(capabilities);
    }
    if (!this.parent && userInstruction?.trim()) {
      builder.addSection('user-instructions', userInstruction.trim(), true);
    }
    return builder.build();
  }

  private throwIfContextBusy(): void {
    if (this.contextBusy) {
      throw new Error(`context is busy for thread ${this.threadId}`);
    }
  }

  async *sendUserMessages(messages: UserMessage[]): AsyncGenerator<AgentThreadAppendContext, void, unknown> {
    if (messages.length === 0) {
      return;
    }

    yield* this.executeContextProcessors('preSend');

    const contextMessages: LLMUserMessage[] = [];
    const sandboxCreatedEvents: SandboxCreatedEvent[] = [];
    const artifactToolsMounted = this.systemToolSets.some(toolSet => toolSet.name === ARTIFACTS_SERVER_ID);
    for (const message of messages) {
      const result = await processAgentUserInput(message, this.sandbox, artifactToolsMounted);
      contextMessages.push(result.message);
      if (result.sandboxCreated) {
        sandboxCreatedEvents.push(buildSandboxCreatedEvent(result.sandboxCreated));
      }
    }

    const append = this.toThreadContextAppend(contextMessages);
    if (append) {
      yield* this.appendToContext({ ...append, output: [], applied_user_events: [] });
    }
    this.pendingSandboxCreatedEvents.push(...sandboxCreatedEvents);
  }

  *send(
    events: (UserToolApprovalEvent | UserToolResponseEvent | UserMCPAuthContinueEvent | LLMToolMessage)[],
  ): Generator<ApplyUserEventsOutput, void, unknown> {
    if (events.length === 0) {
      return;
    }

    const approvals: UserToolApprovalEvent[] = [];
    const clientSideToolResponses: UserToolResponseEvent[] = [];
    const toolMessages: LLMToolMessage[] = [];

    for (const m of events) {
      if (isMCPAuthContinueEvent(m)) {
        this.pendingMCPAuth = false;
      } else if (isApprovalDecisionEvent(m)) {
        approvals.push(m);
      } else if (isClientSideToolResponseEvent(m)) {
        clientSideToolResponses.push(m);
      } else if (isLLMToolMessage(m)) {
        toolMessages.push(m);
      } else {
        const _exhaustive: never = m;
        throw new InvalidAgentSendInputError(`Unsupported send input: ${JSON.stringify(_exhaustive)}`);
      }
    }

    if (clientSideToolResponses.length > 0) {
      const append = this.toThreadContextAppend(
        clientSideToolResponses.map(m => ({
          role: 'tool' as const,
          tool_call_id: m.tool_call_id,
          content: m.content,
        })),
      );
      if (append) {
        yield* this.appendToContext({
          ...append,
          output: [],
          applied_user_events: clientSideToolResponses,
        });
      }
    }

    if (toolMessages.length > 0) {
      const append = this.toThreadContextAppend(toolMessages);
      if (append) {
        yield* this.appendToContext({ ...append, output: [], applied_user_events: [] });
      }
    }

    if (approvals.length > 0) {
      const append = this.toThreadContextAppend(
        approvals.map(a => ({
          type: EventType.USER_TOOL_APPROVAL,
          tool_call_id: a.tool_call_id,
          approval: a.approval,
        })),
      );
      if (append) {
        yield* this.appendToContext({
          ...append,
          output: [],
          applied_user_events: approvals,
        });
      }
    }
  }

  /**
   * Resolve any still-pending approvals covered by policies.
   */
  toPolicyDecisionAppend(
    policiesByServer: ReadonlyMap<string, Record<string, ToolApprovalPolicy>>,
    asOf: Date,
  ): { append: ThreadContextAppend; tool_approval_events: UserToolApprovalEvent[] } | undefined {
    const covered = getPendingApprovalToolCalls(this.context).filter(toolCall => {
      const policies = policiesByServer.get(toolCall.tool_info.mcp_server_name);
      const toolName = toolCall.tool_info.original_tool_name;
      // Own-property only — Record bracket access inherits Object.prototype (e.g. `constructor`).
      if (policies === undefined || !Object.hasOwn(policies, toolName)) {
        return false;
      }
      const policy = policies[toolName];
      return policy !== undefined && ToolSet.isPolicyApplicable(policy, asOf);
    });
    const createdAt = asOf.toISOString();
    const toolApprovalEvents: UserToolApprovalEvent[] = covered.map(toolCall => ({
      type: EventType.USER_TOOL_APPROVAL,
      thread_id: this.threadId,
      tool_call_id: toolCall.id,
      approval: { status: 'allow' },
      id: newEventId(),
      created_at: createdAt,
    }));
    const append = this.toThreadContextAppend(
      toolApprovalEvents.map(approval => ({
        type: EventType.USER_TOOL_APPROVAL,
        tool_call_id: approval.tool_call_id,
        approval: approval.approval,
      })),
    );
    if (append === undefined) {
      return undefined;
    }
    return { append, tool_approval_events: toolApprovalEvents };
  }

  applyContextAppend(append: Pick<ThreadContextAppend, 'context' | 'current_context_usage'>): void {
    this.context = this.context.concat(append.context);
    if (append.current_context_usage !== null) {
      this.currentContextUsage = append.current_context_usage;
    }
  }

  private deriveState(): AgentThreadState {
    const next = deriveAgentThreadState(this.context);
    if (this.currentState) {
      assertValidTransition(this.currentState, next);
    }
    this.currentState = next;
    return next;
  }

  private toThreadContextAppend(context: ContextMessage[]): ThreadContextAppend | undefined {
    if (context.length === 0) {
      return undefined;
    }
    return {
      thread_id: this.threadId,
      context,
      current_context_usage: mergeCurrentContextUsage(
        this.currentContextUsage,
        estimateTokensForContextMessages(context),
      ),
    };
  }

  private *appendToContext(input: {
    thread_id: string;
    context: ContextMessage[];
    current_context_usage: CurrentContextUsage | null;
    output: AgentOutputEvent[];
    applied_user_events: (UserToolApprovalEvent | UserToolResponseEvent)[];
    usage?: CompletionUsage | undefined;
    completion?: SubAgentCompletion | undefined;
  }): Generator<AgentThreadAppendContext, void, unknown> {
    const event: AgentThreadAppendContext = {
      type: InternalEventType.AGENT_CONTEXT_APPEND,
      thread_id: input.thread_id,
      context: input.context,
      output: input.output,
      applied_user_events: input.applied_user_events,
      current_context_usage: input.current_context_usage,
      ...(input.completion && { completion: input.completion }),
    };
    yield event;
    this.applyContextAppend(event);
    if (input.usage) {
      updateMetricsFromUsage(this.metrics, input.usage);
    }
  }

  *overwriteContext(input: {
    reason: 'compaction';
    context?: ContextMessage[] | undefined;
    current_context_usage?: CurrentContextUsage | undefined;
    usage?: CompletionUsage | undefined;
    id?: string | undefined;
    created_at?: string | undefined;
  }): Generator<ThreadOverwriteContextEvent, void, unknown> {
    const context = input.context ?? this.context;
    const currentContextUsage = input.current_context_usage ?? this.currentContextUsage;
    const event: ThreadOverwriteContextEvent = {
      type: EventType.AGENT_CONTEXT_OVERWRITE,
      id: input.id ?? newEventId(),
      created_at: input.created_at ?? new Date().toISOString(),
      thread_id: this.threadId,
      reason: input.reason,
      context,
      current_context_usage: currentContextUsage,
      ...(input.usage !== undefined ? { usage: input.usage } : {}),
    };

    yield event;
    this.context = context;
    this.currentContextUsage = currentContextUsage;
    if (input.usage) {
      updateMetricsFromUsage(this.metrics, input.usage);
    }
  }

  private generateErrorEvent(message: string, output?: ModelMessageEvent): InternalThreadDoneEvent {
    if (this.parent !== undefined) {
      return {
        type: InternalEventType.AGENT_DONE,
        thread_id: this.threadId,
        title: this.title,
        parent: this.parent,
        status: 'error',
        error: message,
        send_to_parent: {
          role: 'tool',
          content: message,
          tool_call_id: this.parent.tool_call_id,
        },
        output,
      };
    }
    return {
      type: InternalEventType.AGENT_DONE,
      thread_id: this.threadId,
      title: this.title,
      status: 'error',
      error: message,
      output,
    };
  }

  *cancel(reason: string): Generator<AgentThreadAppendContext, void, unknown> {
    if (this.parent === undefined) {
      throw new Error('unreachable: cancel() requires a parent thread');
    }
    const completion: SubAgentCompletion = this.preComputedCompletion ?? {
      type: 'cancelled',
      reason,
      send_to_parent: {
        role: 'tool',
        tool_call_id: this.parent.tool_call_id,
        content: reason,
      },
    };
    yield {
      type: InternalEventType.AGENT_CONTEXT_APPEND,
      thread_id: this.threadId,
      context: [],
      output: [],
      applied_user_events: [],
      current_context_usage: null,
      completion,
    };
    this.preComputedCompletion ??= completion;
    this.pendingMCPAuth = false;
  }

  *closeAllOpenToolCalls({
    toolIdToClosureMessages,
    defaultToolClosureContent,
  }: {
    toolIdToClosureMessages: ReadonlyMap<string, LLMToolMessage>;
    defaultToolClosureContent: string;
  }): Generator<AgentThreadAppendContext, void, unknown> {
    this.throwIfAlreadyComplete();
    const openToolCallIds = getOpenToolCallIds(this.context);
    const closed: LLMToolMessage[] = [...openToolCallIds].map(
      id => toolIdToClosureMessages.get(id) ?? { role: 'tool', tool_call_id: id, content: defaultToolClosureContent },
    );
    if (closed.length === 0) {
      return;
    }
    const append = this.toThreadContextAppend(closed);
    if (append) {
      yield* this.appendToContext({ ...append, output: [], applied_user_events: [] });
    }
  }

  hasOpenToolCallId(toolCallId: string): boolean {
    return getOpenToolCallIds(this.context).has(toolCallId);
  }

  getToolSets(): readonly IToolSet[] {
    // Sandbox is not a listed MCP server, but exec session allows live on it.
    return [
      ...this.systemToolSets,
      ...(this.definition.toolSets ?? []),
      ...(this.sandbox === undefined ? [] : [this.sandbox]),
    ];
  }

  isRunnable(): boolean {
    // Cancel leaves the approval or sign-in in context. The child still has to run once
    // so the parent receives the completion and the thread is dropped.
    if (this.preComputedCompletion !== undefined) {
      return true;
    }
    return (
      !this.pendingMCPAuth &&
      getPendingApprovalToolCalls(this.context).length === 0 &&
      getPendingClientSideToolCalls(this.context).length === 0
    );
  }

  isPendingMCPAuth(): boolean {
    return this.pendingMCPAuth;
  }

  validateSendInput(messages: AgentThreadRuntimeSendBatch): void {
    if (messages.length === 0) {
      return;
    }
    this.throwIfAlreadyComplete();

    // Full open set: validates incoming tool responses and dedupes within the batch.
    const openToolCallIds = getOpenToolCallIds(this.context);
    // Subset that blocks a fresh user message: excludes calls OpenToolCallCloser will auto-close
    // during preSend, so a dangling regular tool call doesn't reject a user message it will repair.
    const blockingOpenToolCallIds = getUnclosableOpenToolCallIds(this.context, openToolCallIds);
    const pendingApprovalIds = new Set(getPendingApprovalToolCalls(this.context).map(tc => tc.id));

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m === undefined) {
        continue;
      }
      if (isApprovalDecisionEvent(m)) {
        validateApprovalMessage(m, pendingApprovalIds, i);
        pendingApprovalIds.delete(m.tool_call_id);
      } else if (isUserMessage(m)) {
        validateUserMessage(m, blockingOpenToolCallIds, i);
      } else if (isClientSideToolResponseEvent(m) || isLLMToolMessage(m)) {
        validateToolMessage(m, openToolCallIds, i);
        openToolCallIds.delete(m.tool_call_id);
        blockingOpenToolCallIds.delete(m.tool_call_id);
      } else {
        const _exhaustive: never = m;
        throw new InvalidAgentSendInputError(
          `messages[${String(i)}] has unsupported type: ${JSON.stringify(_exhaustive)}`,
        );
      }
    }
  }

  get model(): AgentModel | undefined {
    return this.resolved?.model;
  }

  /**
   * Resolves the thread's model, recording a routed choice only when it differs from the last one this thread ran.
   * A switch first compacts the context on the model it was built on, in case the incoming model cannot hold it.
   */
  private async *resolveModel(): AsyncGenerator<AgentThreadEvent, ModelResolution, unknown> {
    const resolved = await this.modelResolver();
    const { model, decision } = resolved;
    if (decision !== null) {
      const effort = model.params?.reasoning_effort;
      if (effort === undefined) {
        throw new Error(`Unreachable: routed model ${model.name} has no reasoning effort`);
      }
      const lastUsed = this.lastUsedModel;
      const sameAsLastUsed = lastUsed !== null && lastUsed.name === model.name && lastUsed.effort === effort;
      if (!sameAsLastUsed) {
        // A thread's first model has nothing to switch from.
        if (this.lastUsedModelResolver !== null) {
          yield* this.executeContextProcessors('preModelSwitch', resolved);
        }
        yield {
          type: EventType.THREAD_SWITCH_MODEL,
          id: newEventId(),
          created_at: new Date().toISOString(),
          thread_id: this.threadId,
          model: { name: model.name, params: { reasoning_effort: effort } },
          decision,
        };
      }
    }
    return resolved;
  }

  private requireResolved(): ModelResolution {
    if (this.resolved === undefined) {
      throw new Error(`Unreachable: thread ${this.threadId} runs before its model is resolved`);
    }
    return this.resolved;
  }

  toSnapshot(): AgentThreadSnapshot {
    const capability_state = Object.keys(this.capabilityState).length > 0 ? { ...this.capabilityState } : null;
    return {
      thread_id: this.threadId,
      context: this.context,
      current_context_usage: this.currentContextUsage,
      parent: this.parent ?? null,
      agent_info: this.agentInfo ?? null,
      model: this.resolved === undefined ? null : modelSnapshotFromAgent(this.resolved.model),
      completion: this.preComputedCompletion ?? null,
      pending_mcp_auth: this.pendingMCPAuth,
      capability_state,
    };
  }

  getAgentThreadMetrics(): AgentThreadMetrics {
    return { ...this.metrics };
  }

  /** Drop this running phase's totals. The next one starts from zero. */
  resetRunningPhaseMetrics(): void {
    this.metrics = createEmptyAgentThreadMetrics();
    this.iterations = 0;
  }

  private transformToLLMRequest(tools: ChatCompletionTool[]): LLMCreateParamsStreaming {
    let messages: ChatCompletionMessageParam[] = [];

    if (this.instruction) {
      messages.push({
        role: 'system',
        content: this.instruction,
      });
    }

    if (this.definition.messages) {
      for (const msg of this.definition.messages) {
        if (isLLMContextMessage(msg)) {
          messages.push(toOpenAIChatMessage(msg));
        }
      }
    }

    // NOTE: all this code-golf is to remove `tool_info` before sending the message to Gateway
    // ApprovalDecisionMessage rows are persisted in context but must not be sent to the LLM.
    const contextMessages = this.context.filter(isLLMContextMessage).map(msg => toOpenAIChatMessage(msg));

    messages.push(...contextMessages);

    for (const processor of this.preEphemeralLLMContextProcessors) {
      messages = processor.processPreLLMEphemeral(messages) ?? messages;
    }

    // Model params may include provider extensions (e.g. reasoning_effort) beyond the SDK's
    // ChatCompletionCreateParamsStreaming field set; assign after constructing the typed body.
    // Model identity is owned by the model's client — do not set `model` on the request.
    const requestBody: LLMCreateParamsStreaming = {
      messages,
      stream: true,
      ...(this.definition.responseFormat !== undefined
        ? { response_format: toOpenAIResponseFormat(this.definition.responseFormat) }
        : {}),
    };
    const modelParams = this.requireResolved().model.params;
    if (modelParams) {
      Object.assign(requestBody, modelParams);
    }

    if (tools.length > 0) {
      requestBody.tools = tools;
    }

    return requestBody;
  }

  private computeAssistantMessageUsage(params: {
    requestBody: LLMCreateParamsStreaming;
    usage: CompletionUsage;
    toolMapping: Map<string, MappedMCPTool>;
  }): ModelMessageUsage {
    const { requestBody, usage, toolMapping } = params;
    // Sub-agents have no <user-instructions> section — their agent.instruction is
    // SUB_AGENT_IDENTITY which is harness content, not user-defined instructions.
    const trimmedInstruction = this.definition.instruction?.trim() ?? '';
    const instructionsEstimate = this.parent ? 0 : Math.round(estimateTokensForString(trimmedInstruction));

    const skillsEstimate = this.sandbox?.estimateSkillsTokens() ?? 0;

    let tfyManagedToolTokens = 0;
    let userToolTokens = 0;
    if (requestBody.tools) {
      for (const tool of requestBody.tools) {
        const toolTokens = Math.round(estimateTokensForString(JSON.stringify(tool)));
        const info = 'function' in tool ? toolMapping.get(tool.function.name) : undefined;
        if (info && this.tfyManagedServerNames.has(info.toolSet.name)) {
          tfyManagedToolTokens += toolTokens;
        } else {
          userToolTokens += toolTokens;
        }
      }
    }

    const totalInstructionTokens = Math.round(estimateTokensForString(this.instruction ?? ''));
    const harnessInstructionTokens = Math.max(0, totalInstructionTokens - instructionsEstimate - skillsEstimate);
    const harnessEstimate = harnessInstructionTokens + tfyManagedToolTokens;

    const estimatedComponentsTotal = harnessEstimate + skillsEstimate + instructionsEstimate + userToolTokens;
    const messagesEstimate = Math.max(0, usage.input_tokens - estimatedComponentsTotal);

    return {
      input_tokens: usage.input_tokens,
      output_tokens: usage.output_tokens,
      cache_read_tokens: usage.cache_read_tokens,
      cache_write_tokens: usage.cache_write_tokens,
      input_tokens_breakdown: {
        harness: harnessEstimate,
        skills: skillsEstimate,
        instructions: instructionsEstimate,
        tool_definitions: userToolTokens,
        messages: messagesEstimate,
      },
    };
  }

  private executeContextProcessors(hook: 'preSend'): AsyncGenerator<AgentThreadAppendContext, void, unknown>;
  private executeContextProcessors(
    hook: 'preLLM' | 'postToolCall',
  ): AsyncGenerator<
    | ThreadOverwriteContextEvent
    | ThreadContextCompactionStartedEvent
    | ThreadContextCompactionFinishedEvent
    | AgentThreadAppendContext
    | { type: typeof InternalEventType.PASSTHROUGH; event: RegisteredPassthroughEvent }
    | InternalCapabilityStateEvent,
    void,
    unknown
  >;
  private executeContextProcessors(
    hook: 'preModelSwitch',
    switchingTo: ModelResolution,
  ): AsyncGenerator<AgentThreadEvent, void, unknown>;
  private async *executeContextProcessors(
    hook: 'preSend' | 'preLLM' | 'preModelSwitch' | 'postToolCall',
    switchingTo?: ModelResolution,
  ): AsyncGenerator<
    | ThreadOverwriteContextEvent
    | ThreadContextCompactionStartedEvent
    | ThreadContextCompactionFinishedEvent
    | AgentThreadAppendContext
    | { type: typeof InternalEventType.PASSTHROUGH; event: RegisteredPassthroughEvent }
    | InternalCapabilityStateEvent,
    void,
    unknown
  > {
    const preSend: Readonly<AgentThreadContext> = {
      threadId: this.threadId,
      sandbox: this.sandbox,
      currentContextUsage: this.currentContextUsage,
      context: this.context,
    };
    let processors: (() => AsyncIterable<AgentContextProcessorOutput>)[];
    switch (hook) {
      case 'preSend':
        processors = this.preSendContextProcessors.map(p => () => p.processPreSend(preSend));
        break;
      case 'preLLM': {
        const execution: Readonly<AgentThreadExecutionContext> = {
          ...preSend,
          ...this.requireResolved(),
        };
        processors = this.preLLMContextProcessors.map(p => () => p.processPreLLM(execution));
        break;
      }
      case 'preModelSwitch': {
        // The incoming model is not the thread's model yet, so it is passed in.
        const resolvePreviousModel = this.lastUsedModelResolver;
        if (switchingTo === undefined || resolvePreviousModel === null) {
          throw new Error(`Unreachable: thread ${this.threadId} switches models without a previous one`);
        }
        const execution: Readonly<AgentThreadExecutionContext> = { ...preSend, ...switchingTo };
        processors = this.preModelSwitchContextProcessors.map(
          p => () => p.processPreModelSwitch(execution, resolvePreviousModel),
        );
        break;
      }
      case 'postToolCall': {
        const execution: Readonly<AgentThreadExecutionContext> = {
          ...preSend,
          ...this.requireResolved(),
        };
        processors = this.postToolCallContextProcessor.map(p => () => p.processPostToolCall(execution));
        break;
      }
      default:
        throw new Error(`Unknown hook: ${String(hook)}`);
    }

    for (const processor of processors) {
      for await (const response of processor()) {
        switch (response.type) {
          case InternalEventType.AGENT_CONTEXT_APPEND: {
            const append = this.toThreadContextAppend(response.context);
            if (append) {
              yield* this.appendToContext({
                ...append,
                output: response.output,
                applied_user_events: response.applied_user_events,
                ...(response.current_context_usage !== null
                  ? { current_context_usage: response.current_context_usage }
                  : {}),
              });
            }
            break;
          }
          case EventType.AGENT_CONTEXT_OVERWRITE:
            yield* this.overwriteContext(response);
            break;
          case EventType.THREAD_CONTEXT_COMPACTION_STARTED:
          case EventType.THREAD_CONTEXT_COMPACTION_FINISHED:
            yield {
              ...response,
              thread_id: this.threadId,
            };
            break;
          case InternalEventType.PASSTHROUGH:
            yield response;
            break;
          case InternalEventType.CAPABILITY_STATE:
            if (!this.capabilityStateKeys.has(response.key)) {
              throw new AgentHarnessError(
                'capability_state_error',
                `CAPABILITY_STATE key '${response.key}' is not declared by any capability on thread '${this.threadId}'`,
              );
            }
            yield {
              type: InternalEventType.CAPABILITY_STATE,
              thread_id: this.threadId,
              key: response.key,
              state: response.state,
            };
            this.capabilityState[response.key] = response.state;
            break;
          default: {
            const _exhaustive: never = response;
            return _exhaustive;
          }
        }
      }
    }
  }

  private async initTools(): Promise<{
    initializationInfo: MCPServerInitInfo[];
    authRequirementInfo: MCPAuthRequired[];
    convertedTools: ConvertToolsResult;
    tfyManagedServerNames: Set<string>;
  }> {
    const tfyManagedServers: IToolSet[] = [...this.systemToolSets];
    if (this.sandbox) {
      tfyManagedServers.push(this.sandbox);
    }
    if (this.deferredTool) {
      tfyManagedServers.push(this.deferredTool);
    }
    const userServers = [...(this.definition.toolSets ?? [])];

    const { convertedTools, initializationInfo, authRequirementInfo } = await convertMCPServersToTools({
      tfyManagedServers,
      userServers,
    });
    return {
      initializationInfo,
      authRequirementInfo,
      convertedTools,
      tfyManagedServerNames: new Set(tfyManagedServers.map(s => s.name)),
    };
  }

  private getConvertedTools(): ConvertToolsResult {
    if (!this.convertedTools) {
      throw new Error('unreachable');
    }
    return this.convertedTools;
  }

  private recordLlmCall({
    startedMs,
    outcome,
    finishReason,
  }: {
    startedMs: number;
    outcome: LlmRequestOutcome;
    finishReason: FinishReason | null;
  }): void {
    const metrics = getOperationMetrics();
    const providerType = this.resolved?.model.providerType;
    if (metrics === undefined || providerType === undefined) {
      return;
    }
    metrics.recordLlmRequest({
      providerType,
      outcome,
      finishReason: finishReason ?? 'none',
      durationSeconds: elapsedSeconds(startedMs),
    });
  }

  private recordLlmTimeToFirstToken(startedMs: number): void {
    const metrics = getOperationMetrics();
    const providerType = this.resolved?.model.providerType;
    if (metrics === undefined || providerType === undefined) {
      return;
    }
    metrics.recordLlmTimeToFirstToken({
      providerType,
      durationSeconds: elapsedSeconds(startedMs),
    });
  }

  /** Adds the in-memory server label of each deferred call to the finish delta, where its arguments are complete. */
  private async withResolvedDeferredToolCalls({
    delta,
    streamedToolCalls,
    toolMapping,
  }: {
    delta: ModelMessageDeltaEvent;
    streamedToolCalls: Map<number, StreamedToolCall>;
    toolMapping: Map<string, MappedMCPTool>;
  }): Promise<ModelMessageDeltaEvent> {
    const deferredTool = this.deferredTool;
    if (deferredTool === undefined) {
      return delta;
    }
    const resolvedToolCalls: ExtendedDeltaToolCall[] = [];
    for (const [index, toolCall] of streamedToolCalls) {
      const mapped = toolMapping.get(toolCall.name);
      const isDeferredCall = mapped?.toolSet === deferredTool && mapped.originalToolName === CALL_TOOL_NAME;
      if (!isDeferredCall || toolCall.id === '') {
        continue;
      }
      const toolInfo = await deferredTool.displayToolInfo(tryParseToolArgs(toolCall.arguments));
      if (toolInfo === undefined) {
        continue;
      }
      resolvedToolCalls.push({ index, id: toolCall.id, tool_info: toolInfo });
    }
    if (resolvedToolCalls.length === 0) {
      return delta;
    }
    return { ...delta, tool_calls: [...(delta.tool_calls ?? []), ...resolvedToolCalls] };
  }

  /**
   * Classifies the shell commands this message wants to run, while the arguments are complete and `tool_info` is
   * not yet frozen into the context. Marking a command as needing approval is what pauses the turn and raises the
   * card for it.
   */
  private async withExecApprovals(
    assistantMessage: InternalEnrichedAssistantMessage,
  ): Promise<{ message: InternalEnrichedAssistantMessage; verdicts: Map<string, ExecVerdict> }> {
    const gate = this.execApprovalGate;
    const toolCalls = assistantMessage.tool_calls;
    if (gate === undefined || toolCalls === undefined) {
      return { message: assistantMessage, verdicts: new Map() };
    }
    const execCalls = toolCalls.filter(toolCall => isSandboxExecToolCall(toolCall.tool_info));
    if (execCalls.length === 0) {
      return { message: assistantMessage, verdicts: new Map() };
    }
    // A remembered exec allow covers every later shell command on this sandbox.
    if (this.sandbox?.hasApplicableApprovalPolicy(SANDBOX_EXEC_TOOL_NAME) === true) {
      return { message: assistantMessage, verdicts: new Map() };
    }
    const verdicts = await gate.classify({
      toolCalls: execCalls,
      context: this.context,
      threadId: this.threadId,
    });
    return {
      message: {
        ...assistantMessage,
        tool_calls: toolCalls.map(toolCall =>
          verdicts.get(toolCall.id)?.outcome === 'review'
            ? { ...toolCall, tool_info: { ...toolCall.tool_info, is_approval_required: true } }
            : toolCall,
        ),
      },
      verdicts,
    };
  }

  /** One durable record per classified exec, so the score can be read back from the session later. */
  private execApprovalEvents({
    verdicts,
    sourceEventId,
  }: {
    verdicts: Map<string, ExecVerdict>;
    sourceEventId: string;
  }): ExecApprovalEvent[] {
    return [...verdicts.entries()].map(([toolCallId, verdict]) => ({
      type: EventType.EXEC_APPROVAL,
      id: newEventId(),
      created_at: new Date().toISOString(),
      thread_id: this.threadId,
      tool_call_id: toolCallId,
      source_event_id: sourceEventId,
      outcome: verdict.outcome,
      reason: verdict.outcome === 'review' ? verdict.reason : null,
      decision: verdict.decision === null ? null : { confidence: verdict.decision.probability },
    }));
  }

  private async *stepLLMCall(
    tools: ChatCompletionTool[],
    toolMapping: Map<string, MappedMCPTool>,
    signal?: AbortSignal,
  ): AsyncGenerator<AgentThreadEvent, { outcome: StepOutcome; modelMessageEventId: string }, unknown> {
    const modelMessageEventId = newEventId();
    if (signal?.aborted) {
      return { outcome: 'exit', modelMessageEventId };
    }

    for await (const event of this.executeContextProcessors('preLLM')) {
      yield event;
    }

    const requestBody = this.transformToLLMRequest(tools);
    // Duration includes the provider stream and each delta's drain. appendToContext stays outside.
    const requestStartedMs = performance.now();
    const { model, autoRouted } = this.requireResolved();
    const llmStream = model.client.create(requestBody, {
      metadata: {
        'tfg.thread_id': this.threadId,
        'tfg.usage_reason': 'session',
        ...(autoRouted ? { 'tfg.model_type': 'auto' } : {}),
      },
    });

    // We start the delta stream with a model message event.
    // `model` FQN is known from the bound client before any chunk arrives.
    yield {
      type: EventType.MODEL_MESSAGE,
      thread_id: this.threadId,
      created_at: new Date().toISOString(),
      id: modelMessageEventId,
      model: toEventModel(model),
    } satisfies ModelMessageEvent;

    let firstDeltaTimestamped = false;
    let modelMessageUsage: ModelMessageUsage | undefined = undefined;
    const streamedToolCalls = new Map<number, StreamedToolCall>();
    let result: Awaited<ReturnType<typeof llmStream.next>>;
    try {
      result = await llmStream.next();
      while (!result.done) {
        const chunk = result.value;
        if (chunk.usage) {
          modelMessageUsage = this.computeAssistantMessageUsage({
            requestBody,
            usage: chunk.usage,
            toolMapping,
          });
        }
        const event = await buildModelMessageDeltaEvent({
          chunk,
          threadId: this.threadId,
          toolMapping,
          usage: modelMessageUsage,
          id: modelMessageEventId,
          logger: this.logger,
        });
        if (event) {
          let deltaEvent = event;
          if (!firstDeltaTimestamped) {
            firstDeltaTimestamped = true;
            this.recordLlmTimeToFirstToken(requestStartedMs);
            deltaEvent = { ...event, created_at: new Date().toISOString() };
          }
          for (const fragment of deltaEvent.tool_calls ?? []) {
            appendStreamedToolCallFragment({
              streamedToolCalls,
              fragment,
            });
          }
          if (deltaEvent.finish_reason != null) {
            deltaEvent = await this.withResolvedDeferredToolCalls({
              delta: deltaEvent,
              streamedToolCalls,
              toolMapping,
            });
          }
          yield deltaEvent;
        }
        result = await llmStream.next();
      }
    } catch (error) {
      this.recordLlmCall({
        startedMs: requestStartedMs,
        outcome: isLlmCallAborted({ error, signal }) ? 'aborted' : 'error',
        finishReason: null,
      });
      throw error;
    }

    // If the stream was aborted mid-way, result.value.output is only a partial
    // accumulation of the deltas — not the true complete response. Skip the
    // final model.message event to avoid emitting an inconsistent assembled message.
    if (signal?.aborted) {
      this.recordLlmCall({
        startedMs: requestStartedMs,
        outcome: 'aborted',
        finishReason: result.value.finish_reason,
      });
      return { outcome: 'exit', modelMessageEventId };
    }

    this.recordLlmCall({
      startedMs: requestStartedMs,
      outcome: 'success',
      finishReason: result.value.finish_reason,
    });

    // should be computed by this point but in case provider never gives out any delta with usage, compute it now.
    modelMessageUsage ??= this.computeAssistantMessageUsage({
      requestBody,
      usage: result.value.usage,
      toolMapping,
    });
    const { message: assistantMessage, verdicts: execVerdicts } = await this.withExecApprovals(
      await enrichAssistantMessage({
        assistantMessage: result.value.output,
        toolMapping,
        // During context persistence, we have the complete message and hence the tool arguments are available.
        // Hence, we resolve the underlying tool to get the tool information.
        resolveUnderlyingTool: true,
      }),
    );
    const contextAssistantMessage = toContextAssistantMessage(assistantMessage);
    const finishReason = result.value.finish_reason;
    const agentAssistantMessage = buildModelMessageEvent({
      assistantMessage,
      threadId: this.threadId,
      finishReason,
      usage: modelMessageUsage,
      id: modelMessageEventId,
      model: toEventModel(model),
    });

    const finishError = finishReasonErrorMessage({
      finishReason,
      outputTokens: result.value.usage.output_tokens,
      maxOutputTokens: resolveMaxOutputTokens(requestBody),
    });

    let completion: SubAgentCompletion | undefined;
    if (this.parent) {
      if (finishError !== undefined) {
        const errorMessage = assistantMessageContentToStringForSubAgent(assistantMessage.content, finishError);
        completion = {
          type: 'error',
          output: agentAssistantMessage,
          error_message: errorMessage,
          send_to_parent: { role: 'tool', tool_call_id: this.parent.tool_call_id, content: errorMessage },
        };
      } else if (!hasToolCalls(assistantMessage)) {
        const content = assistantMessageContentToStringForSubAgent(assistantMessage.content);
        completion = {
          type: 'done',
          output: agentAssistantMessage,
          send_to_parent: { role: 'tool', tool_call_id: this.parent.tool_call_id, content },
        };
      }
    }

    const append = this.toThreadContextAppend([contextAssistantMessage]);
    if (append) {
      yield* this.appendToContext({
        ...append,
        output: [agentAssistantMessage],
        applied_user_events: [],
        current_context_usage: currentContextUsageFromCompletion(result.value.usage),
        usage: result.value.usage,
        completion,
      });
    }
    // Persist after the model.message so source_event_id already names a stored call.
    for (const event of this.execApprovalEvents({
      verdicts: execVerdicts,
      sourceEventId: modelMessageEventId,
    })) {
      yield event;
    }
    this.iterations++;

    if (finishError !== undefined) {
      const errorContent = completion?.type === 'error' ? completion.error_message : finishError;
      yield this.generateErrorEvent(errorContent, agentAssistantMessage);
      return { outcome: 'exit', modelMessageEventId };
    }

    if (hasToolCalls(assistantMessage)) {
      return { outcome: 'continue', modelMessageEventId };
    }

    // No tool calls: this thread is finished. A child must already have send_to_parent
    // from the completion built above; the root only reports the assistant output.
    if (this.parent !== undefined) {
      if (completion === undefined) {
        throw new Error('unreachable: child finished without a completion');
      }
      yield this.buildReplayEvent(completion);
    } else {
      yield {
        type: InternalEventType.AGENT_DONE,
        thread_id: this.threadId,
        title: this.title,
        status: 'done',
        output: agentAssistantMessage,
      };
    }
    return { outcome: 'exit', modelMessageEventId };
  }

  private async *stepToolResponse(
    toolMapping: Map<string, MappedMCPTool>,
  ): AsyncGenerator<AgentThreadEvent, StepOutcome, unknown> {
    const assistantMessage = lastAssistantInContext(this.context);
    if (!assistantMessage) {
      throw new Error('unreachable');
    }

    const openIds = getOpenToolCallIds(this.context);
    const openCalls = assistantMessage.tool_calls?.filter(tc => openIds.has(tc.id)) ?? [];
    const decisions = scanApprovalDecisions(this.context);

    const assistantForExecution: InternalEnrichedAssistantMessage = {
      ...assistantMessage,
      tool_calls: openCalls,
    };
    const {
      toolCallResults,
      initializationInfo,
      createThreadEvents,
      sandboxCreated,
      authRequirementInfo,
      approvalRequiredToolCalls,
      clientSideToolCalls,
      events: passthroughEvents,
    } = await executeToolCalls({
      assistantMessage: assistantForExecution,
      toolMapping,
      threadId: this.threadId,
      approvalDecisions: decisions,
    });
    void clientSideToolCalls;
    if (approvalRequiredToolCalls.length > 0) {
      throw new Error('Unreachable');
    }

    if (initializationInfo.length > 0) {
      yield buildMCPInitializeEvent(initializationInfo, this.threadId);
    }

    if (sandboxCreated) {
      yield buildSandboxCreatedEvent(sandboxCreated);
    }

    for (const event of passthroughEvents) {
      yield { type: InternalEventType.PASSTHROUGH, event };
    }

    const toolIdsBeforeProcessing = toolCallResults.map(t => t.message.tool_call_id);
    const toolResponseExecution: Readonly<AgentThreadExecutionContext> = {
      threadId: this.threadId,
      sandbox: this.sandbox,
      currentContextUsage: this.currentContextUsage,
      context: this.context,
      ...this.requireResolved(),
    };
    for (const processor of this.toolResponseProcessors) {
      const processorResult = await processor.process(toolCallResults, toolResponseExecution);
      if (processorResult.sandboxCreated) {
        yield buildSandboxCreatedEvent(processorResult.sandboxCreated);
      }
      for (const event of processorResult.events ?? []) {
        yield { type: InternalEventType.PASSTHROUGH, event };
      }
    }
    if (toolIdsBeforeProcessing.length !== toolCallResults.length) {
      throw Error('Some tool call processor has removed tool call.');
    }
    const toolIdsAfterProcessing = new Set(toolCallResults.map(t => t.message.tool_call_id));

    if (!toolIdsBeforeProcessing.every(id => toolIdsAfterProcessing.has(id))) {
      throw Error('Tool call IDs do not match after processing.');
    }

    const agentToolMessages: ToolResponseEvent[] = toolCallResults.map(t => {
      const { role, ...toolMessage } = t.message;
      void role;
      return {
        ...toolMessage,
        type: EventType.TOOL_RESPONSE,
        id: newEventId(),
        created_at: t.completedAt,
        thread_id: this.threadId,
      };
    });
    for (const msg of agentToolMessages) {
      yield msg;
    }
    // tool.response is persisted by the session/response layer when yielded; only mutate context here.
    const append = this.toThreadContextAppend(toolCallResults.map(t => t.message));
    if (append) {
      yield* this.appendToContext({ ...append, output: [], applied_user_events: [] });
    }
    if (authRequirementInfo.length > 0) {
      yield buildMCPAuthRequiredEvent(authRequirementInfo, this.threadId);
      this.pendingMCPAuth = true;
      return 'exit';
    }

    for await (const event of this.executeContextProcessors('postToolCall')) {
      yield event;
    }
    for (const event of createThreadEvents) {
      yield event;
    }
    if (createThreadEvents.length > 0) {
      return 'exit';
    }

    return 'continue';
  }

  private *stepUserInputRequired(modelMessageEventId: string): Generator<AgentThreadEvent, StepOutcome, unknown> {
    const pendingClientSideToolCalls = getPendingClientSideToolCalls(this.context);
    if (pendingClientSideToolCalls.length > 0) {
      const responseRequiredEvent: ToolResponseRequiredEvent = {
        type: EventType.TOOL_RESPONSE_REQUIRED,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: this.threadId,
        tool_calls: pendingClientSideToolCalls.map(tc => ({ id: tc.id, source_event_id: modelMessageEventId })),
      };
      yield responseRequiredEvent;
    }

    const pendingApprovalToolCalls = getPendingApprovalToolCalls(this.context);
    if (pendingApprovalToolCalls.length > 0) {
      const event: ToolApprovalRequiredEvent = {
        type: EventType.TOOL_APPROVAL_REQUIRED,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: this.threadId,
        tool_calls: pendingApprovalToolCalls.map(({ id }) => ({ id, source_event_id: modelMessageEventId })),
      };
      yield event;
    }
    return 'exit';
  }

  private buildReplayEvent(c: SubAgentCompletion): InternalChildThreadDoneEvent {
    if (this.parent === undefined) {
      throw new Error('unreachable: completion replay requires a parent thread');
    }
    const base = {
      type: InternalEventType.AGENT_DONE,
      thread_id: this.threadId,
      title: this.title,
      parent: this.parent,
      send_to_parent: c.send_to_parent,
    } satisfies Pick<InternalChildThreadDoneEvent, 'type' | 'thread_id' | 'title' | 'parent' | 'send_to_parent'>;
    if (c.type === 'done') {
      return { ...base, status: 'done', output: c.output };
    }
    if (c.type === 'error') {
      return { ...base, status: 'error', error: c.error_message, output: c.output };
    }
    return { ...base, status: 'cancelled', reason: c.reason };
  }

  private throwIfAlreadyComplete(): void {
    if (this.preComputedCompletion !== undefined) {
      throw new InvalidAgentSendInputError(`thread ${this.threadId} is already complete`);
    }
  }

  async *execute(options?: { signal?: AbortSignal | undefined }): AsyncGenerator<AgentThreadEvent, void, unknown> {
    const signal = options?.signal;

    this.throwIfContextBusy();
    if (!this.isRunnable()) {
      throw new Error(`thread ${this.threadId} is not runnable`);
    }
    this.contextBusy = true;
    this.currentState = null;

    // there should always be this top level try-catch block because agent execution cant raise an error. it should yield an error event.
    try {
      if (this.preComputedCompletion) {
        yield this.buildReplayEvent(this.preComputedCompletion);
        return;
      }

      // A rebuild does not route again, so this turn's model has to be on the checkpoint
      // before tool init, where an MCP sign-in can pause the turn.
      this.resolved ??= yield* this.resolveModel();

      if (!this.convertedTools) {
        const { initializationInfo, authRequirementInfo, convertedTools, tfyManagedServerNames } =
          await this.tracing.withInitSpan(() => this.initTools());

        if (initializationInfo.length > 0) {
          yield buildMCPInitializeEvent(initializationInfo, this.threadId);
        }

        if (authRequirementInfo.length > 0) {
          yield buildMCPAuthRequiredEvent(authRequirementInfo, this.threadId);
          this.pendingMCPAuth = true;
          return;
        }
        // After MCP_INITIALIZE yield, and only if auth did not block:
        // This is so that we re-run initTools after mcp auth continue.
        this.convertedTools = convertedTools;
        this.tfyManagedServerNames = tfyManagedServerNames;
      }

      const { tools, toolMapping } = this.getConvertedTools();

      const iterationLimit = this.definition.iterationLimit ?? DEFAULT_ITERATION_LIMIT;
      // Starts empty; set only after stepLLMCall in this execute(). That is intentional:
      // user-input-required is only reachable here right after an LLM step that produced
      // pending approval/client-side tools (which sets currentModelMessageEventId first).
      // A resumed turn that is still awaiting user input never reaches this loop — orchestrator
      // send() / validateSendInput rejects empty or incomplete batches before execute runs.
      let currentModelMessageEventId = '';

      for (;;) {
        for (;;) {
          const sandboxCreatedEvent = this.pendingSandboxCreatedEvents.shift();
          if (sandboxCreatedEvent === undefined) {
            break;
          }
          yield sandboxCreatedEvent;
        }

        const state = this.deriveState();
        let outcome: StepOutcome;
        switch (state) {
          case 'llm-call-required': {
            // Cancel only before network/side-effecting steps (LLM call, tool execution), never before 'user-input-required', so the required event is always emitted once the assistant message is committed.
            if (signal?.aborted) {
              return;
            }
            if (this.iterations >= iterationLimit) {
              getOperationMetrics()?.recordHarnessLimit({ limit: 'iteration_limit' });
              yield this.generateErrorEvent(
                `You have reached iteration limit of ${String(iterationLimit)}, please request again`,
              );
              return;
            }

            const llmResult = yield* this.stepLLMCall(tools, toolMapping, signal);
            outcome = llmResult.outcome;
            currentModelMessageEventId = llmResult.modelMessageEventId;
            break;
          }
          case 'tool-response-required': {
            if (signal?.aborted) {
              return;
            }
            outcome = yield* this.stepToolResponse(toolMapping);
            break;
          }
          case 'user-input-required': {
            // Intentionally no cancellation check here — see comment in 'llm-call-required'.
            // source_event_id comes from currentModelMessageEventId; see comment where it is declared.
            outcome = yield* this.stepUserInputRequired(currentModelMessageEventId);
            break;
          }
          default: {
            throw new Error('unreachable');
          }
        }
        if (outcome === 'exit') {
          return;
        }
      }
    } catch (error) {
      // Providers / transports often reject with plain objects; instanceof Error would
      // otherwise collapse those into an opaque "Unknown error occurred" in Agent Steps.
      // Model-provider failures are classified at the LLM call. turn.done only keeps the message.
      const reportedByModelSelection = error instanceof AgentHarnessError && error.code === 'auto_model_unavailable';
      this.logger.error('Agent thread execution failed', {
        ...extractErrorLogFields(error),
        ...(error instanceof ModelProviderError || reportedByModelSelection || !isReportableError(error)
          ? {}
          : { reportable_error: { error } }),
      });
      yield this.generateErrorEvent(describeUnknownError(error));
    } finally {
      this.contextBusy = false;
    }
  }
}

function assertUniqueStateKeys(capabilities: readonly AgentCapability[]): void {
  const seen = new Set<string>();
  for (const capability of capabilities) {
    const key = capability.state?.key;
    if (!key) {
      continue;
    }
    if (seen.has(key)) {
      throw new AgentHarnessError(
        'capability_state_error',
        `Duplicate capability state key '${key}' — each key may be claimed by at most one capability`,
      );
    }
    seen.add(key);
  }
}

function claimCapabilityState(
  capabilities: readonly AgentCapability[],
  input: CapabilityState | undefined,
  logger: Logger,
): CapabilityState {
  if (!input) {
    return {};
  }
  const claimedKeys = new Set(capabilities.map(c => c.state?.key).filter((k): k is string => typeof k === 'string'));
  const claimed: CapabilityState = {};
  for (const [key, value] of Object.entries(input)) {
    if (!claimedKeys.has(key)) {
      logger.warn(`Dropping unclaimed capability_state key '${key}' — no capability declares it`);
      continue;
    }
    claimed[key] = value;
  }
  return claimed;
}

function isLlmCallAborted({ error, signal }: { error: unknown; signal: AbortSignal | undefined }): boolean {
  if (signal?.aborted === true) {
    return true;
  }
  return error instanceof Error && error.name === 'AbortError';
}
