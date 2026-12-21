import type { Logger } from 'winston';
import { z } from 'zod';
import type { AttachmentContentCache } from '../attachments/AttachmentContentCache';
import type { SessionAttachmentResolver } from '../attachments/SessionAttachmentResolver';
import type { AgentCapability, CapabilityState, JsonValue } from '../capabilities/AgentCapability';
import type { RegisteredPassthroughEvent, WithRegisteredPassthrough } from '../events/PassthroughEvents';
import {
  ModelSnapshotSchema,
  type AgentInfo,
  type AgentOutputEvent,
  type AgentParent,
  type ApprovalDecisionMessage,
  type BaseMCPAuthRequiredEvent,
  type MCPInitializeEvent,
  type MCPServerAuthInfo,
  type MCPServerInitInfo,
  type ModelMessageDeltaEvent,
  type ModelMessageEvent,
  type ModelSnapshot,
  type SandboxCreatedEvent,
  type ThreadContextCompactionFinishedEvent,
  type ThreadContextCompactionStartedEvent,
  type ThreadCreatedEvent,
  type ThreadOverwriteContextEvent,
  type ThreadStateError,
  type ThreadSwitchModelEvent,
  type ToolApprovalRequiredEvent,
  type ToolResponseEvent,
  type ToolResponseRequiredEvent,
  type UserMCPAuthContinueEvent,
  type UserMessage,
  type UserToolApprovalEvent,
  type UserToolApprovalPolicyEvent,
  type UserToolResponseEvent,
} from '../events/schema';
import type { InternalEnrichedAssistantMessage, LLMToolMessage, LLMUserMessage } from '../llm/LLMTypes';
import type { DecisionModelChoice } from '../llm/openaiSchemas';
import type { HarnessSandbox } from '../sandbox/Sandbox';
import type { AgentTracing } from '../tracing/AgentTracing';
import type { AgentDefinition } from './AgentDefinition';
import type { AgentModel } from './AgentModel';
import type { CurrentContextUsage } from './contextUsage';

export { ModelSnapshotSchema, type ModelSnapshot };
export type { AgentInfo, AgentParent };

/** Canonical string constants for internal (non-wire) orchestration event `type` fields. */
export const InternalEventType = {
  AGENT_CREATE_SUBAGENT: 'internal.agent.create_subagent',
  AGENT_CONTEXT_APPEND: 'internal.agent.context.append',
  AGENT_DONE: 'internal.agent.done',
  // TODO(agent): revisit broader internal.* naming scheme for harness-only event types.
  PASSTHROUGH: 'agent.passthrough',
  MCP_AUTH_REQUIRED: 'internal.mcp.auth_required',
  MCP_AUTH_CONTINUE: 'internal.mcp.auth_continue',
  APPROVAL_POLICY_APPLY: 'internal.approval_policy.apply',
  CAPABILITY_STATE: 'internal.capability.state',
  // Turn lifecycle transition (paused ↔ running).
  TURN_STATE: 'internal.turn.state',
} as const;

/**
 * Cross-turn capability KV write. Processors emit without `thread_id`
 * ({@link AgentContextProcessorOutput}); AgentThread stamps `thread_id` when yielding.
 */
export interface InternalCapabilityStateEvent {
  type: typeof InternalEventType.CAPABILITY_STATE;
  thread_id: string;
  key: string;
  state: JsonValue;
}

export interface InternalPassthroughEvent {
  type: typeof InternalEventType.PASSTHROUGH;
  event: RegisteredPassthroughEvent;
}

export const InternalPassthroughEventSchema: z.ZodType<InternalPassthroughEvent> = z.object({
  type: z.literal(InternalEventType.PASSTHROUGH),
  event: z.custom<RegisteredPassthroughEvent>(),
});

export type InternalMCPAuthRequiredEvent = Omit<BaseMCPAuthRequiredEvent, 'thread_id'> & {
  type: typeof InternalEventType.MCP_AUTH_REQUIRED;
  thread_id: string;
  mcp_servers: MCPServerAuthInfo[];
};

export interface InternalMCPAuthContinueEvent {
  type: typeof InternalEventType.MCP_AUTH_CONTINUE;
  event: UserMCPAuthContinueEvent;
  thread_ids: string[];
}

export interface InternalApprovalPolicyApplyEvent {
  type: typeof InternalEventType.APPROVAL_POLICY_APPLY;
  event: UserToolApprovalPolicyEvent;
  /** Nested context mutations — not yielded AGENT_CONTEXT_APPEND events. */
  context_appends: ThreadContextAppend[];
  /**
   * One allow event per tool call already waiting when this policy arrived.
   * Later calls covered by the same policy do not add another event.
   */
  tool_approval_events: UserToolApprovalEvent[];
  mcp_servers_patches: MCPServerInitInfo[];
}

export type SubAgentCompletion =
  | { type: 'done'; output: ModelMessageEvent; send_to_parent: LLMToolMessage }
  | { type: 'error'; output: ModelMessageEvent; error_message: string; send_to_parent: LLMToolMessage }
  | { type: 'cancelled'; reason: string; send_to_parent: LLMToolMessage };

export type InternalMainThreadDoneEvent = {
  type: typeof InternalEventType.AGENT_DONE;
  thread_id: string;
  title: string;
  parent?: undefined; // TODO (chiragjn): we should drop this field
} & (
  | { status: 'done'; output: ModelMessageEvent }
  | { status: 'error'; error: string; output?: ModelMessageEvent | undefined }
);

export type InternalChildThreadDoneEvent = {
  type: typeof InternalEventType.AGENT_DONE;
  thread_id: string;
  title: string;
  parent: AgentParent;
} & (
  | { status: 'done'; output: ModelMessageEvent; send_to_parent: LLMToolMessage }
  | { status: 'error'; error: string; output?: ModelMessageEvent | undefined; send_to_parent: LLMToolMessage }
  | { status: 'cancelled'; reason: string; send_to_parent: LLMToolMessage }
);

export type InternalThreadDoneEvent = InternalMainThreadDoneEvent | InternalChildThreadDoneEvent;

export type LLMContextMessage = LLMUserMessage | InternalEnrichedAssistantMessage | LLMToolMessage;

export type ContextMessage = LLMContextMessage | ApprovalDecisionMessage;

export interface ThreadContextAppend {
  thread_id: string;
  context: ContextMessage[];
  current_context_usage: CurrentContextUsage | null;
}

export interface AgentThreadCreateSubAgent {
  type: typeof InternalEventType.AGENT_CREATE_SUBAGENT;
  thread_id: string;
  tool_call_id: string;
  agent_info: AgentInfo;
}

export interface AgentThreadAppendContext extends ThreadContextAppend {
  type: typeof InternalEventType.AGENT_CONTEXT_APPEND;
  /** Agent outputs published with this append (model.message, tool.response, …). */
  output: AgentOutputEvent[];
  /** Inbound user events applied with this append (approval / client tool-responses) */
  applied_user_events: (UserToolApprovalEvent | UserToolResponseEvent)[];
  completion?: SubAgentCompletion | undefined;
}

/**
 * Single runtime send item (no internal LLM tool messages).
 */
export type AgentSendInput = UserToolApprovalEvent | UserToolResponseEvent | UserMessage;

/**
 * Homogeneous send batch: all user messages, or all approval/tool-response events (id-seeded).
 * Mixed batches are rejected at the HTTP/orchestrator boundary.
 */
export type AgentThreadSendBatch = UserMessage[] | (UserToolApprovalEvent | UserToolResponseEvent)[];

export type AgentThreadEvent =
  | ThreadSwitchModelEvent
  | ModelMessageEvent
  | ModelMessageDeltaEvent
  | ToolResponseEvent
  | AgentThreadCreateSubAgent
  | AgentThreadAppendContext
  | ThreadOverwriteContextEvent
  | ThreadContextCompactionStartedEvent
  | ThreadContextCompactionFinishedEvent
  | InternalThreadDoneEvent
  | InternalMCPAuthRequiredEvent
  | InternalMCPAuthContinueEvent
  | InternalCapabilityStateEvent
  | MCPInitializeEvent
  | SandboxCreatedEvent
  | ToolApprovalRequiredEvent
  | ToolResponseRequiredEvent
  | InternalApprovalPolicyApplyEvent
  | InternalPassthroughEvent;

export type ApplyUserEventsOutput = AgentThreadAppendContext;

/** A turn-level non-terminal transition emitted by the executor loop when it parks/resumes. */
export interface InternalTurnStateEvent {
  type: typeof InternalEventType.TURN_STATE;
  transition: { status: 'paused' } | { status: 'running' };
}

export type AgentThreadExecutionEvent =
  | WithRegisteredPassthrough<ThreadCreatedEvent | Exclude<AgentThreadEvent, InternalPassthroughEvent>>
  | InternalTurnStateEvent;

export interface AgentThreadExecutionResult {
  status: 'done';
  output: ModelMessageEvent | null;
  root_agent_error?: Pick<ThreadStateError, 'error' | 'output'> | undefined;
}

/** Public send items plus internal LLM tool messages (child→parent delivery). */
export type AgentThreadRuntimeSendInput = AgentSendInput | LLMToolMessage;

/** Public homogeneous batches or an internal LLM tool-message batch. Not barrel-exported. */
export type AgentThreadRuntimeSendBatch = AgentThreadSendBatch | LLMToolMessage[];

export interface AgentThreadSnapshot {
  thread_id: string;
  context: ContextMessage[];
  current_context_usage: CurrentContextUsage;
  parent: AgentParent | null;
  agent_info: AgentInfo | null;
  /** Model and effort this thread resolved to. Updated every turn for the main thread, and set when a subagent is created. */
  model: ModelSnapshot | null;
  completion: SubAgentCompletion | null;
  pending_mcp_auth: boolean;
  /** Cross-turn capability KV. Keys: capability.state.key; `tfy.` reserved for builtins. */
  capability_state: CapabilityState | null;
}

/** Model for this thread. `autoRouted` is true when its model calls go through auto routing, even if the thread keeps the model it already had. */
export interface ModelResolution {
  model: AgentModel;
  autoRouted: boolean;
  decision: DecisionModelChoice | null;
}

export interface AgentThreadConstructorInput {
  definition: AgentDefinition;
  /** Resolves the thread's model when it first runs. */
  resolveModel: () => Promise<ModelResolution>;
  threadId: string;
  title: string;
  parent?: AgentParent | undefined;
  agentInfo?: AgentInfo | undefined;
  context?: ContextMessage[] | undefined;
  currentContextUsage?: CurrentContextUsage | undefined;
  preComputedCompletion?: SubAgentCompletion | undefined;
  /** Restores a wait on `user.mcp_auth_continue` when the thread is rebuilt from a snapshot. */
  pendingMCPAuth?: boolean | undefined;
  sandbox?: HarnessSandbox | undefined;
  attachmentResolver?: SessionAttachmentResolver | undefined;
  attachmentContentCache?: AttachmentContentCache | undefined;
  capabilities?: readonly AgentCapability[] | undefined;
  /**
   * Previous turn's capability_state for hydration. Optional — omit on first
   * turn / fresh sub-agent. The constructor is the sole hydration site.
   */
  capabilityState?: CapabilityState | undefined;
  /** Model this thread last ran on. Null when it has not run before. */
  lastUsedModel: ModelSnapshot | null;
  /**
   * Rebuilds the model this thread last ran on, so its context can be compacted on that model before the thread
   * switches away. Null when the thread has not run before. Only called if that compaction is needed.
   */
  resolveLastUsedModel: (() => Promise<ModelResolution>) | null;
  tracing: AgentTracing;
  logger: Logger;
}
