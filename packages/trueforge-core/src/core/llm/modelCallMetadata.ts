import type { AgentMetadata } from './ILLM';

/** Why a model call is made. Add a value here for each new use case. */
export type ModelUsageReason = 'session' | 'compaction' | 'auto_selection';

/**
 * Gateway metadata every model call carries. Building it here keeps the keys the same at every call site, and the
 * required fields stop a call from leaving them out.
 */
export function modelCallMetadata(input: {
  threadId: string;
  modelUsageReason: ModelUsageReason;
  /** Whether auto routing or the caller picked the model; omitted when the call has no such distinction. */
  modelSelection?: 'auto' | 'fixed' | undefined;
}): AgentMetadata {
  return {
    'tfg.thread_id': input.threadId,
    'tfg.usage_reason': input.modelUsageReason,
    ...(input.modelSelection === undefined ? {} : { 'tfg.model_selection': input.modelSelection }),
  };
}
