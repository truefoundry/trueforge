import type { CallToolRequest, CallToolResult, ListToolsResult } from '@modelcontextprotocol/sdk/types.js';
import type { RegisteredPassthroughEvent } from '../events/PassthroughEvents';
import type {
  AgentInfo,
  ApprovalDecision,
  ApprovalDecisionDeny,
  MCPServerAuthInfo,
  MCPServerInitInfo,
  ToolApprovalPolicy,
} from '../events/schema';
import type { InternalToolCallInfo } from '../llm/LLMTypes';
import type { McpServerClass } from '../observability/operationMetrics';
import type { SandboxInfo } from '../sandbox/Sandbox';

export interface MCPAuthRequired {
  servers: MCPServerAuthInfo[];
}

export type ToolSchema = ListToolsResult['tools'][number];

export interface AgentToolSchema extends ToolSchema {
  preload: boolean;
}

export interface AuthRequiredResponse {
  authRequired: MCPAuthRequired;
}

/** From {@link IToolSet.callTool}: the server needs OAuth, and this turn does not ask the user to sign in. */
export interface AuthDisabledResponse {
  /** The tool result the model gets. */
  message: string;
}

export function isAuthRequired(response: ListToolsResponse | CallToolResponse): response is AuthRequiredResponse {
  return 'authRequired' in response;
}

export function isAuthDisabled(response: CallToolResponse): response is AuthDisabledResponse {
  return 'message' in response;
}

export interface ListToolsResolvedResponse {
  result: { tools: AgentToolSchema[] };
  // Set only when this call opened the connection; undefined when it reused an open one.
  newConnectionInfo: MCPServerInitInfo | undefined;
}

export type ListToolsResponse = ListToolsResolvedResponse | AuthRequiredResponse;

export interface CallToolResolvedResponse {
  result: CallToolResult;
  // Set only when this call opened the connection; undefined when it reused an open one.
  newConnectionInfo: MCPServerInitInfo | undefined;
  // Set to true on the call that created the sandbox; emits `sandbox.created` upstream.
  sandboxCreated?: boolean | undefined;
  // Set on every sandbox-backed call; used for tracing.
  sandboxInfo?: SandboxInfo | undefined;
  events?: readonly RegisteredPassthroughEvent[] | undefined;
}

export type CallToolResultResponse = CallToolResolvedResponse | AuthRequiredResponse | AuthDisabledResponse;

export interface CallToolCreateSubAgentResponse {
  createSubAgent: AgentInfo;
}

export interface ApprovalRequiredResponse {
  approvalRequired: { tool_info: InternalToolCallInfo };
}

export function isApprovalRequiredResponse(response: CallToolResponse): response is ApprovalRequiredResponse {
  return 'approvalRequired' in response;
}

/** Approval was denied, by the user or by the turn's auto response, so the tool never ran. */
export interface ApprovalDeniedResponse {
  approvalDenied: ApprovalDecisionDeny;
}

export function isApprovalDenied(response: CallToolResponse): response is ApprovalDeniedResponse {
  return 'approvalDenied' in response;
}

export interface ClientSideToolRequiredResponse {
  clientSideToolRequired: { tool_info: InternalToolCallInfo };
}

export function isClientSideToolRequiredResponse(
  response: CallToolResponse,
): response is ClientSideToolRequiredResponse {
  return 'clientSideToolRequired' in response;
}

export type CallToolResponse =
  | CallToolResultResponse
  | CallToolCreateSubAgentResponse
  | ApprovalRequiredResponse
  | ApprovalDeniedResponse
  | ClientSideToolRequiredResponse;

export function isCallToolResponseCreateSubAgent(
  response: CallToolResponse,
): response is CallToolCreateSubAgentResponse {
  return 'createSubAgent' in response;
}

export function isCallToolResponseResult(response: CallToolResponse): response is CallToolResolvedResponse {
  return 'result' in response;
}

type CallToolResultMetadata = Omit<CallToolResolvedResponse, 'result'>;

const EMPTY_METADATA: CallToolResultMetadata = { newConnectionInfo: undefined };

export function toolResultResponse(params: {
  text: string;
  overrides?: Partial<CallToolResultMetadata> | undefined;
  isError?: boolean | undefined;
}): CallToolResolvedResponse {
  return {
    result: { content: [{ type: 'text', text: params.text }], ...(params.isError && { isError: true }) },
    ...EMPTY_METADATA,
    ...params.overrides,
  };
}

/** Per-call context the agent loop knows and the tool does not. */
export interface ToolCallContext {
  approvalDecision?: ApprovalDecision | undefined;
  toolCallId: string;
  threadId: string;
}

/** Narrow public MCP server contract. Private implementations may expose additional members. */
export interface IToolSet {
  readonly name: string;
  readonly id: string;
  readonly serverClass: McpServerClass;
  readonly description?: string | undefined;

  // True when every exposed tool is eager. DeferredTool uses the inverse.
  readonly preload: boolean;

  // Outcome-oriented preflight flag: Tool.ts calls listTools() initially when
  // this is true. It does not expose enable/disable/preload selector policy.
  readonly hasPreloadedTools: boolean;

  listTools(): Promise<ListToolsResponse>;

  callTool(params: CallToolRequest['params'], context?: ToolCallContext): Promise<CallToolResponse>;

  toolCallInfo(params: CallToolRequest['params'], resolveUnderlyingTool?: boolean): Promise<InternalToolCallInfo>;

  /** In-memory tool call info without triggering `listTools()` or approval/auth lookups. */
  identifyToolCall(params: CallToolRequest['params']): Promise<InternalToolCallInfo>;

  // Existing synchronous Code Mode allow-list. Optional implementations fall
  // back to the current unrestricted envelope; callTool still enforces policy.
  getAllowedToolNamesForSandbox?(): string[] | undefined;

  // True when tools can be approval-gated and the policy methods below record
  // policies. Local tool sets never require approval and implement them as no-ops.
  readonly supportsApprovals: boolean;
  setApprovalPolicy(toolName: string, policy: ToolApprovalPolicy): void;
  getApprovalPolicies(): Record<string, ToolApprovalPolicy>;
  hasApplicableApprovalPolicy(toolName: string): boolean;
}

/** Policy-free tool provider; a {@link ToolSet} wraps it to layer per-agent selector policy on top. */
export interface ToolSource {
  readonly name: string;
  readonly id: string;
  readonly serverClass: McpServerClass;
  readonly description?: string | undefined;

  listTools(): Promise<ListToolsResolvedResponse | AuthRequiredResponse>;

  callTool(params: CallToolRequest['params'], context?: ToolCallContext): Promise<CallToolResponse>;

  toolCallInfo(params: CallToolRequest['params'], resolveUnderlyingTool?: boolean): Promise<InternalToolCallInfo>;
}
