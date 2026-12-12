import type { VercelAIProviderName } from './VercelAILLM';

/** Why a model call is made. */
export type ModelUsageReason = 'session' | 'compaction' | 'auto_selection';

export interface AgentMetadata extends Record<string, string> {
  'tfg.thread_id': string;
  'tfg.usage_reason': ModelUsageReason;
}

/** Per-call options for a single model request, shared by every model client kind. */
export interface LLMRequestOptions {
  /** Extra outbound headers for this call only. */
  headers?: Record<string, string> | undefined;
  /**
   * Call tags merged into the TrueFoundry gateway `x-tfy-metadata` header for this call.
   * Other providers get only `tfg.thread_id`, as the `x-tfg-thread-id` header.
   */
  metadata?: AgentMetadata | undefined;
}

/** Gateway header carrying stringified JSON metadata (TrueFoundry AI Gateway). */
const X_TFY_METADATA = 'x-tfy-metadata';

/** Plain thread header for non-TrueFoundry providers, so a proxy can tell subagent calls apart. */
const X_TFG_THREAD_ID = 'x-tfg-thread-id';

/**
 * Merge client defaults with per-call headers/metadata.
 * TrueFoundry also stamps anthropic-beta, forward-pings, and folds `metadata` into `x-tfy-metadata`.
 * Other providers get only `tfg.thread_id`, as `x-tfg-thread-id`.
 */
export function buildOutboundRequestHeaders(input: {
  providerType: VercelAIProviderName;
  clientHeaders: Record<string, string>;
  options: LLMRequestOptions | undefined;
}): Record<string, string> {
  let headers: Record<string, string> = {
    ...input.clientHeaders,
    ...input.options?.headers,
  };

  if (input.providerType !== 'truefoundry') {
    const threadId = input.options?.metadata?.['tfg.thread_id'];
    return threadId === undefined ? headers : { ...headers, [X_TFG_THREAD_ID]: threadId };
  }

  // More straightforward than mutating tool definitions for fine-grained tool streaming.
  // TODO: fine-grained-tool-streaming-2025-05-14 is considered deprecated.
  headers = {
    ...headers,
    'anthropic-beta': 'fine-grained-tool-streaming-2025-05-14',
    'x-tfy-forward-pings': 'true',
  };

  const metadata = input.options?.metadata;
  if (metadata === undefined || Object.keys(metadata).length === 0) {
    return headers;
  }

  let existing: Record<string, string> = {};
  const withoutMetadata: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === X_TFY_METADATA) {
      try {
        const parsed: unknown = JSON.parse(value);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existing = Object.fromEntries(
            Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
          );
        }
      } catch {
        existing = {};
      }
      continue;
    }
    withoutMetadata[key] = value;
  }

  return {
    ...withoutMetadata,
    [X_TFY_METADATA]: JSON.stringify({ ...existing, ...metadata }),
  };
}
