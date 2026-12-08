import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import type {
  ThreadContextCompactionFinishedEvent,
  ThreadContextCompactionStartedEvent,
  ThreadOverwriteContextEvent,
} from '../events/schema';
import type {
  AgentThreadAppendContext,
  ContextMessage,
  InternalCapabilityStateEvent,
  InternalPassthroughEvent,
  ModelResolution,
} from '../runtime/AgentThread.types';
import type { CurrentContextUsage } from '../runtime/contextUsage';
import type { HarnessSandbox } from '../sandbox/Sandbox';

/** Ambient thread state passed Readonly to every hook. */
export interface AgentThreadContext {
  threadId: string;
  sandbox?: HarnessSandbox | undefined;
  currentContextUsage: CurrentContextUsage;
  context: ContextMessage[];
}

/** Thread state for hooks that run while the thread executes on a model. */
export interface AgentThreadExecutionContext extends AgentThreadContext, ModelResolution {}

export type AgentContextProcessorOverwriteContext = Omit<ThreadOverwriteContextEvent, 'thread_id'>;

export type AgentContextProcessorAppendContext = Omit<AgentThreadAppendContext, 'thread_id'>;

/** Processors omit thread_id — AgentThread stamps it (same as append/overwrite). */
export type AgentContextProcessorCapabilityState = Omit<InternalCapabilityStateEvent, 'thread_id'>;

export type AgentContextProcessorCompactionStarted = Omit<ThreadContextCompactionStartedEvent, 'thread_id'>;

export type AgentContextProcessorCompactionFinished = Omit<ThreadContextCompactionFinishedEvent, 'thread_id'>;

export type AgentContextProcessorOutput =
  | AgentContextProcessorOverwriteContext
  | AgentContextProcessorAppendContext
  | AgentContextProcessorCompactionStarted
  | AgentContextProcessorCompactionFinished
  | InternalPassthroughEvent
  | AgentContextProcessorCapabilityState;

export interface PreSendContextProcessor {
  processPreSend(execution: Readonly<AgentThreadContext>): AsyncIterable<AgentContextProcessorAppendContext>;
}

// NOTE: Saved in Redis, Saved in AgentThread in memory. Persisted accross Agent Loop.
export interface PreLLMAgentContextProcessor {
  processPreLLM(execution: Readonly<AgentThreadExecutionContext>): AsyncIterable<AgentContextProcessorOutput>;
}

/**
 * Runs when routing switches the thread to a different model, before the switch is recorded.
 * `execution.model` is the incoming model; `resolvePreviousModel` rebuilds the outgoing one on demand.
 */
export interface PreModelSwitchContextProcessor {
  processPreModelSwitch(
    execution: Readonly<AgentThreadExecutionContext>,
    resolvePreviousModel: () => Promise<ModelResolution>,
  ): AsyncIterable<AgentContextProcessorOutput>;
}

export interface PostToolCallAgentContextProcessor {
  processPostToolCall(execution: Readonly<AgentThreadExecutionContext>): AsyncIterable<AgentContextProcessorOutput>;
}

// NOTE: Not saved in Redis, Not saved in AgentThread in memory. Not persisted accross Agent Loop.
export interface PreLLMEphemeralAgentContextProcessor {
  processPreLLMEphemeral(input: ChatCompletionMessageParam[]): ChatCompletionMessageParam[] | undefined;
}
