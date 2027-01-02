import type { PartState } from '@assistant-ui/core/react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import { parse as parsePartialJson } from 'partial-json';

import type { ToolCallStatus } from '../atoms/ToolCallCard.js';

export const SUB_AGENT_TOOL_NAME = 'create_sub_agent';
export const ASK_USER_TOOL_NAME = 'ask_user_question';
export const PUSH_ARTIFACT_TOOL_NAME = 'push_artifact';
export const WEB_FETCH_TOOL_NAME = 'web_fetch';

/** Tool names that should be rendered as a sandbox execution card. */
export const SANDBOX_TOOL_NAMES = new Set(['exec', 'sandbox_exec']);

/** Built-in web tools whose `objective` summarizes the call for the user. */
export const WEB_SEARCH_TOOL_NAMES = new Set(['web_search', WEB_FETCH_TOOL_NAME]);

/** MCP meta-tools that wrap actual tool calls (deferred tool loading). */
export const MCP_META_TOOLS = new Set(['call_tool', 'list_tools', 'get_tool_info', 'get_tool_output_schema']);

type JsonParseResult = { success: true; value: unknown; isPartial: boolean } | { success: false };

function parseJsonIncrementally(content: string): JsonParseResult {
  try {
    return { success: true, value: JSON.parse(content), isPartial: false };
  } catch {
    const trimmed = content.trim();
    if (trimmed[0] !== '{' && trimmed[0] !== '[') return { success: false };

    try {
      return { success: true, value: parsePartialJson(content), isPartial: true };
    } catch {
      return { success: false };
    }
  }
}

function isUnknownRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

export function parseAskUserQuestionArgs(argsText: string | undefined): {
  question?: string;
  options?: string[];
} {
  if (!argsText) return {};
  try {
    const parsed: unknown = JSON.parse(argsText);
    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const record = parsed as Record<string, unknown>;
    const question = typeof record.question === 'string' ? record.question : undefined;
    const options = Array.isArray(record.options)
      ? record.options.filter((item): item is string => typeof item === 'string')
      : undefined;
    return { question, options };
  } catch {
    return {};
  }
}

export function getAskUserAnswerResult(result: unknown): string | undefined {
  if (result === undefined || result === null) return undefined;
  if (typeof result === 'string') {
    const trimmed = result.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof result === 'object' && 'content' in result) {
    const content = (result as { content?: unknown }).content;
    if (typeof content === 'string' && content.trim()) {
      return content.trim();
    }
  }
  return undefined;
}

/** Success payload from `push_artifact`; null when the result is missing, an error, or unparseable. */
export function parsePushArtifactResult(result: unknown): { artifactId: string; name: string } | null {
  if (result == null) return null;

  let value: unknown = result;
  if (typeof result === 'string') {
    const trimmed = result.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (isUnknownRecord(value) && Array.isArray(value.content)) {
    const text = value.content[0];
    if (isUnknownRecord(text) && typeof text.text === 'string') {
      try {
        value = JSON.parse(text.text);
      } catch {
        return null;
      }
    }
  }

  if (!isUnknownRecord(value)) return null;
  if (typeof value.error_message === 'string') return null;
  const artifactId = value.artifact_id;
  const name = value.name;
  if (typeof artifactId !== 'string' || artifactId.length === 0) return null;
  if (typeof name !== 'string' || name.length === 0) return null;
  return { artifactId, name };
}

/** Successful `push_artifact` calls in a message, in call order; failed or unparseable pushes are skipped. */
export function savedPushArtifacts(
  parts: readonly PartState[],
): Array<{ toolCallId: string; artifactId: string; name: string }> {
  const saved: Array<{ toolCallId: string; artifactId: string; name: string }> = [];
  for (const part of parts) {
    if (part.type !== 'tool-call' || part.toolName !== PUSH_ARTIFACT_TOOL_NAME) continue;
    if (toStatus(part.status?.type) !== 'success') continue;
    const parsed = parsePushArtifactResult(part.result);
    if (parsed == null) continue;
    saved.push({ toolCallId: part.toolCallId, artifactId: parsed.artifactId, name: parsed.name });
  }
  return saved;
}

export function hasPendingToolApproval(
  approval: { approved?: boolean; resolution?: 'cancelled' | 'expired' } | undefined,
) {
  return approval != null && approval.approved === undefined && approval.resolution === undefined;
}

export function formatDuration(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) {
    const tenths = Math.floor(seconds * 10) / 10;
    // Keep a real sub-100ms call visible without a "<" prefix.
    const shown = tenths === 0 && ms > 0 ? 0.1 : tenths;
    return `${shown.toFixed(1)}s`;
  }
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
}

export function toStatus(statusType: string | undefined): ToolCallStatus {
  if (statusType === 'complete') return 'success';
  if (statusType === 'incomplete') return 'error';
  return 'running';
}

function hasMeaningfulToolError(error: unknown): boolean {
  if (error == null) return false;
  if (typeof error === 'string') return error.trim().length > 0;
  if (Array.isArray(error)) return error.length > 0;
  return typeof error === 'object';
}

/** MCP wraps tool failures as `{ error: ... }`; sandbox infra failures use `success: false`. Nonzero exitCode alone is not a tool error. */
export function toolResultIndicatesError(result: unknown): boolean {
  if (result === undefined || result === null) return false;

  let value: unknown = result;
  if (typeof result === 'string') {
    // Status only needs complete JSON; leave malformed/partial text as non-error.
    try {
      value = JSON.parse(result);
    } catch {
      return false;
    }
  }

  if (!isUnknownRecord(value)) return false;
  if (value.success === false) return true;
  if (value.success === true) return false;
  return hasMeaningfulToolError(value.error);
}

export function parseSandboxArgs(argsText: string | undefined): {
  command?: string;
  intent?: string;
  argsJson?: string;
} {
  if (!argsText) return {};
  const parsed = parseJsonIncrementally(argsText);
  if (!parsed.success || !isUnknownRecord(parsed.value)) return { argsJson: argsText };

  return {
    command: typeof parsed.value.command === 'string' ? parsed.value.command : undefined,
    intent: typeof parsed.value.intent === 'string' ? parsed.value.intent : undefined,
    argsJson: parsed.isPartial ? argsText : JSON.stringify(parsed.value, null, 2),
  };
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function nonEmptyStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(item => (typeof item === 'string' ? collapseWhitespace(item) : '')).filter(Boolean);
}

/** Human-readable summary for `web_search` / `web_fetch`: `objective`, else queries or URLs. */
export function parseWebSearchSummary({
  toolName,
  argsText,
}: {
  toolName: string;
  argsText: string | undefined;
}): string | undefined {
  if (typeof argsText !== 'string' || !argsText) return undefined;
  try {
    const parsed = parseJsonIncrementally(argsText);
    if (!parsed.success || !isUnknownRecord(parsed.value)) return undefined;

    const objective = typeof parsed.value.objective === 'string' ? collapseWhitespace(parsed.value.objective) : '';
    if (objective) return objective;

    const fallback = nonEmptyStrings(
      toolName === WEB_FETCH_TOOL_NAME ? parsed.value.urls : parsed.value.search_queries,
    );
    return fallback.length > 0 ? fallback.join(', ') : undefined;
  } catch {
    return undefined;
  }
}

export function parseSandboxResult(result: string | undefined): {
  exitCode?: number | null;
  resultText?: string;
  resultJson?: string;
} {
  if (result === undefined) return {};
  const parsed = parseJsonIncrementally(result);
  if (!parsed.success || !isUnknownRecord(parsed.value)) return { resultText: result };

  const response = isUnknownRecord(parsed.value.response) ? parsed.value.response : undefined;
  const exitCode = typeof response?.exitCode === 'number' ? response.exitCode : null;
  const resultText = typeof response?.result === 'string' ? response.result : undefined;
  return {
    exitCode,
    resultText,
    resultJson: parsed.isPartial ? result : JSON.stringify(parsed.value, null, 2),
  };
}

export function parseMcpToolArgs(argsText: string | undefined): {
  mcpServer?: string;
  innerToolName?: string;
  input?: unknown;
} {
  if (!argsText) return {};
  try {
    const parsed = JSON.parse(argsText) as {
      mcp_server?: string;
      tool_name?: string;
      input?: unknown;
    };
    return {
      mcpServer: parsed.mcp_server,
      innerToolName: parsed.tool_name,
      input: parsed.input,
    };
  } catch {
    return {};
  }
}

/** Longest argument text shown on an approval before it is cut, so a huge payload cannot push the buttons away. */
export const APPROVAL_ARGS_MAX_CHARS = 2000;

/**
 * The arguments a reviewer approves, pretty-printed. Only a `call_tool` call is unwrapped to the
 * `input` it forwards; every other tool, including the other MCP meta tools and a direct tool whose
 * own arguments happen to be named `mcp_server` or `tool_name`, shows its arguments as they are.
 * Cut at {@link APPROVAL_ARGS_MAX_CHARS} with a note. Undefined when there is nothing to show.
 */
export function approvalArgsPreview(argsText: string | undefined, toolName?: string): string | undefined {
  if (!argsText?.trim()) return undefined;
  let text = argsText.trim();
  try {
    const parsed: unknown = JSON.parse(text);
    const shown = toolName === 'call_tool' && isUnknownRecord(parsed) && 'input' in parsed ? parsed.input : parsed;
    if (shown === undefined || (isUnknownRecord(shown) && Object.keys(shown).length === 0)) {
      return undefined;
    }
    text = JSON.stringify(shown, null, 2);
  } catch {
    // Not JSON: show the raw text as received.
  }
  return text.length > APPROVAL_ARGS_MAX_CHARS
    ? `${text.slice(0, APPROVAL_ARGS_MAX_CHARS)}\n… ${text.length - APPROVAL_ARGS_MAX_CHARS} more characters`
    : text;
}

export function getJsonDisplayValue(content: string | undefined): {
  value: string;
  isJson: boolean;
} {
  if (!content?.trim()) return { value: '', isJson: false };
  const trimmed = content.trim();
  if (trimmed[0] !== '{' && trimmed[0] !== '[') {
    return { value: content, isJson: false };
  }
  try {
    const parsed: unknown = JSON.parse(content);
    return { value: JSON.stringify(parsed, null, 2), isJson: true };
  } catch {
    return { value: content, isJson: false };
  }
}

export function getToolResultContent(content: unknown): {
  data: string;
  isJson: boolean;
} {
  try {
    if (!content) return { isJson: false, data: '' };

    const parsedResult = typeof content === 'string' && content.trim().startsWith('{') ? JSON.parse(content) : content;

    if (
      typeof parsedResult === 'object' &&
      parsedResult != null &&
      Array.isArray((parsedResult as { content?: unknown }).content)
    ) {
      const text = (parsedResult as { content: Array<{ text?: unknown }> }).content[0]?.text || '';
      const display = getJsonDisplayValue(typeof text === 'string' ? text : JSON.stringify(text));
      return { data: display.value, isJson: display.isJson };
    }
    const display = getJsonDisplayValue(typeof parsedResult === 'string' ? parsedResult : JSON.stringify(parsedResult));
    return { data: display.value, isJson: display.isJson };
  } catch {
    return { data: String(content), isJson: false };
  }
}

export function resolveSubAgentMeta(part: ToolCallMessagePartProps): {
  agentName: string;
  instruction: string;
  stepCount: number;
} {
  const artifactSubAgent = (
    part as {
      artifact?: {
        subAgents?: Array<{
          title?: string;
          agentInfo?: { name?: string; input?: string };
        }>;
      };
    }
  ).artifact?.subAgents?.[0];
  const firstNested = part.messages?.[0];
  const subAgent = (
    firstNested?.metadata?.custom as { subAgent?: { title?: string; name?: string; input?: string } } | undefined
  )?.subAgent;
  return {
    agentName:
      subAgent?.title ??
      subAgent?.name ??
      artifactSubAgent?.title ??
      artifactSubAgent?.agentInfo?.name ??
      part.toolName,
    instruction: subAgent?.input ?? artifactSubAgent?.agentInfo?.input ?? '',
    stepCount: part.messages?.length ?? 0,
  };
}

export function mcpDisplayName(
  toolName: string,
  mcpServer: string | undefined,
  innerToolName: string | undefined,
): string {
  if (toolName === 'list_tools' && mcpServer) {
    return `list_tools (${mcpServer})`;
  }
  if (toolName === 'call_tool' && innerToolName) {
    return mcpServer ? `call_tool: ${innerToolName} (${mcpServer})` : `call_tool: ${innerToolName}`;
  }
  if ((toolName === 'get_tool_info' || toolName === 'get_tool_output_schema') && innerToolName && mcpServer) {
    return `${toolName}: ${innerToolName} (${mcpServer})`;
  }
  return toolName;
}
