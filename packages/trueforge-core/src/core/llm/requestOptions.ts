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
   * Call tags for this call. The TrueFoundry gateway gets all tags in `x-tfy-metadata`; other providers
   * get the ids in `TFG_TAG_HEADERS` as plain headers.
   */
  metadata?: AgentMetadata | undefined;
}

/** Gateway header carrying stringified JSON metadata (TrueFoundry AI Gateway). */
const X_TFY_METADATA = 'x-tfy-metadata';

/** Call tags non-TrueFoundry providers get as plain headers, so a proxy can group a session's calls. */
const TFG_TAG_HEADERS = {
  'tfg.agent_id': 'x-tfg-agent-id',
  'tfg.session_id': 'x-tfg-session-id',
  'tfg.turn_id': 'x-tfg-turn-id',
  'tfg.thread_id': 'x-tfg-thread-id',
} as const;

/**
 * Merge client defaults with per-call headers/metadata. Other providers get the `TFG_TAG_HEADERS` ids as
 * headers. TrueFoundry instead gets `metadata` folded into `x-tfy-metadata`, plus anthropic-beta and forward-pings.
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

  const metadata = input.options?.metadata;
  if (input.providerType !== 'truefoundry') {
    for (const [tag, header] of Object.entries(TFG_TAG_HEADERS)) {
      const value = metadata?.[tag];
      if (value !== undefined) {
        headers[header] = value;
      }
    }
    return headers;
  }

  // More straightforward than mutating tool definitions for fine-grained tool streaming.
  // TODO: fine-grained-tool-streaming-2025-05-14 is considered deprecated.
  headers = {
    ...headers,
    'anthropic-beta': 'fine-grained-tool-streaming-2025-05-14,thinking-binding-controls-2026-08-01',
    'x-tfy-forward-pings': 'true',
  };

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
