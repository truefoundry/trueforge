import type { ChatCompletionCreateParams, ChatCompletionCreateParamsStreaming } from 'openai/resources/chat';
import type { ExtendedChatCompletionChunk, RawAssistantMessageWithUsage } from './LLMTypes';

/** Why a model call is made. */
export type ModelUsageReason = 'session' | 'compaction' | 'auto_selection';

/**
 * Tags sent to the TrueFoundry gateway as `x-tfy-metadata`. Every call names its thread and why it is made; any other
 * tag can ride along. Ignored for non-TrueFoundry providers.
 */
export interface AgentMetadata extends Record<string, string> {
  'tfg.thread_id': string;
  'tfg.usage_reason': ModelUsageReason;
}

/**
 * OpenAI chat-completion request shapes with `model` removed.
 * The bound ILLM client owns model identity (e.g. VercelAILLM providerConfig);
 * callers must not invent a model string just to satisfy OpenAI's required field.
 */
export type LLMCreateParams = Omit<ChatCompletionCreateParams, 'model'>;
export type LLMCreateParamsStreaming = Omit<ChatCompletionCreateParamsStreaming, 'model'>;

/** Per-call options for a single LLM request. */
export interface LLMRequestOptions {
  /** Extra outbound headers for this call only. */
  headers?: Record<string, string> | undefined;
}

export interface ILLM {
  create(
    body: LLMCreateParamsStreaming,
    metadata: AgentMetadata,
    options?: LLMRequestOptions,
  ): AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown>;
  createNonStream(
    body: LLMCreateParams,
    metadata: AgentMetadata,
    options?: LLMRequestOptions,
  ): Promise<RawAssistantMessageWithUsage>;
}
