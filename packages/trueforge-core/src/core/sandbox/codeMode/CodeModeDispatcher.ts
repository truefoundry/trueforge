import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { context, defaultTextMapGetter } from '@opentelemetry/api';
import { unsuppressTracing, W3CTraceContextPropagator } from '@opentelemetry/core';
import { randomUUID } from 'node:crypto';
import { McpConnectionError } from '../../errors';
import type { InternalToolCallInfo } from '../../llm/LLMTypes';
import {
  type CallToolResponse,
  isApprovalRequiredResponse,
  isAuthRequired,
  isCallToolResponseCreateSubAgent,
  isCallToolResponseResult,
  type IToolSet,
} from '../../mcp/IMCPServer';
import { DEFAULT_REQUIRE_APPROVAL_FOR_TOOLS, toolRequiresApproval } from '../../mcp/toolSelectors';
import { toToolCallInfo } from '../../runtime/contextUtils';
import { extractErrorLogFields } from '../../util/errorLogFields';
import type {
  CodeModeApprovalDenied,
  CodeModeApprovalHandle,
  CodeModeDenialCause,
  CodeModeErrorSource,
  CodeModeReply,
  CodeModeRequest,
} from './types';
import { NO_DENIAL_REASON } from './types';

/** Minimal logger surface used by Code Mode (avoids a hard winston dep for PoC binders). */
export interface CodeModeLogger {
  child(bindings: Record<string, unknown>): CodeModeLogger;
  error(message: string, meta?: unknown): void;
}

// Caller-caused failure: retrying won't help.
class InvalidMCPUsageError extends Error {
  override readonly name = 'InvalidMCPUsageError';
}

/**
 * Cap on gated calls one script may have in flight at once. The broker batches a run's pending
 * calls into one `tool.approval_required` carrying each whole tool call, so fan-out width is
 * event width: without a bound, a loop over a large list becomes a single outsized event to
 * persist and stream, and that many decisions handed to one person at once.
 *
 * The value is a round ceiling rather than a measured limit. Nothing is known to approach it.
 */
export const MAX_OUTSTANDING_APPROVALS = 32;

/**
 * Cap on the result copied onto the card. The script keeps the whole value; this copy is
 * transcript and UI only, and Code Mode exists so a large payload stays in the sandbox rather
 * than being persisted and streamed to every client.
 */
const MAX_REPORTED_RESULT_CHARS = 4_000;

function forCard(content: string): string {
  if (content.length <= MAX_REPORTED_RESULT_CHARS) {
    return content;
  }
  return `${content.slice(0, MAX_REPORTED_RESULT_CHARS)} [truncated, ${String(content.length)} chars total]`;
}

function isHttpClientError(error: unknown): error is { status: number } {
  if (typeof error !== 'object' || error === null || !('status' in error)) {
    return false;
  }
  const { status } = error;
  return typeof status === 'number' && status >= 400 && status < 500;
}

function classifyErrorSource(e: unknown): CodeModeErrorSource {
  if (e instanceof InvalidMCPUsageError) {
    return 'caller';
  }
  if (isHttpClientError(e)) {
    return 'caller';
  }
  if (e instanceof McpConnectionError && e.statusCode >= 400 && e.statusCode < 500) {
    return 'caller';
  }
  return 'internal';
}

// Direct W3C extractor, NOT the global `propagation` API. The gateway-wide propagator
// refuses to restore traceparent unless internal-secret headers are present. Code Mode
// is intra-process trusted, so we bypass that gate and honor the sandbox carrier.
const _w3cExtractor = new W3CTraceContextPropagator();

/**
 * Per-exec routing entry registered around `sandbox_exec`. Carries the originating thread, the
 * orchestrator's approval callback handle, and this exec's own in-flight approval count so one
 * script hitting the ceiling cannot starve another thread's script.
 */
interface ExecRoute {
  readonly threadId: string;
  readonly approvals: CodeModeApprovalHandle | null;
  outstandingApprovals: number;
}

/**
 * Shared Code Mode policy leaf: tool routing, authz, error `source`. No NATS/UDS.
 */
export class CodeModeDispatcher {
  private readonly toolSets: Map<string, IToolSet>;
  private readonly approvalsEnabled: boolean;
  // One dispatcher serves every concurrent exec, so each script's thread and approval handle
  // are looked up by the exec id it reports rather than held as a single current value.
  private readonly execRoutes = new Map<string, ExecRoute>();
  private readonly logger: CodeModeLogger;
  private closed = false;

  constructor(params: { toolSets: readonly IToolSet[]; approvalsEnabled: boolean; logger: CodeModeLogger }) {
    this.toolSets = new Map();
    for (const server of params.toolSets) {
      this.toolSets.set(server.name, server);
    }
    this.approvalsEnabled = params.approvalsEnabled;
    this.logger = params.logger.child({ module: 'CodeModeDispatcher' });
  }

  /** Called by Sandbox around each exec so bridged calls can reach their originating thread. */
  beginExec(params: { sandboxToolCallId: string; threadId: string; approvals: CodeModeApprovalHandle | null }): void {
    this.execRoutes.set(params.sandboxToolCallId, {
      threadId: params.threadId,
      approvals: params.approvals,
      outstandingApprovals: 0,
    });
  }

  /** The script is gone once its exec returns, so anything it left waiting is abandoned. */
  endExec(sandboxToolCallId: string): void {
    const route = this.execRoutes.get(sandboxToolCallId);
    this.execRoutes.delete(sandboxToolCallId);
    route?.approvals?.closeExec(sandboxToolCallId);
  }

  close(): void {
    this.closed = true;
    this.execRoutes.clear();
  }

  async dispatch(params: {
    request: CodeModeRequest;
    traceCarrier: Readonly<Record<string, string>>;
  }): Promise<CodeModeReply> {
    if (this.closed) {
      return { ok: false, error: 'Code Mode dispatcher is closed', source: 'transport' };
    }

    const ctx = _w3cExtractor.extract(
      unsuppressTracing(context.active()),
      { ...params.traceCarrier },
      defaultTextMapGetter,
    );

    try {
      const result = await context.with(ctx, () => this.route(params.request));
      return { ok: true, result };
    } catch (e) {
      const source = classifyErrorSource(e);
      const errorMessage = e instanceof Error ? e.message : 'Unknown Code Mode dispatch error';
      this.logger.error(`Code Mode dispatch failed (source=${source})`, {
        ...extractErrorLogFields(e),
        ...(source === 'internal' ? { reportable_error: { error: e, extra: { source } } } : {}),
      });
      return { ok: false, error: errorMessage, source };
    }
  }

  private route(request: CodeModeRequest): Promise<unknown> {
    switch (request.op) {
      case 'list_tools':
        return this.handleListTools(request);
      case 'call_tool':
        return this.handleCallTool(request);
      default:
        throw new InvalidMCPUsageError(`Unknown Code Mode operation`);
    }
  }

  private getToolSet(serverName: string): IToolSet {
    const server = this.toolSets.get(serverName);
    if (!server) {
      throw new InvalidMCPUsageError(`MCP server '${serverName}' is not available for this agent`);
    }
    return server;
  }

  private async handleListTools(req: { server: string }): Promise<unknown> {
    const { server } = req;
    const mcp = this.getToolSet(server);
    const response = await mcp.listTools();
    if (isAuthRequired(response)) {
      throw new InvalidMCPUsageError(`MCP server '${server}' requires OAuth; cannot list tools from sandbox`);
    }
    return response.result;
  }

  private async handleCallTool(req: {
    server: string;
    tool: string;
    arguments?: Record<string, unknown> | undefined;
    sandbox_tool_call_id?: string | undefined;
  }): Promise<unknown> {
    const { server, tool, arguments: args } = req;
    const toolSet = this.getToolSet(server);
    if (!this.approvalsEnabled) {
      await this.assertAllowedWithoutApprovals(toolSet, tool);
    }
    const response = await toolSet.callTool({ name: tool, arguments: args ?? {} });
    if (isAuthRequired(response)) {
      throw new InvalidMCPUsageError(`MCP server '${server}' requires OAuth; cannot call tool from sandbox`);
    }
    if (isCallToolResponseCreateSubAgent(response)) {
      throw new InvalidMCPUsageError(`Tool '${server}/${tool}' creates a sub-agent and is not callable from sandbox`);
    }
    if (this.approvalsEnabled && isApprovalRequiredResponse(response)) {
      return this.awaitApproval({
        server,
        tool,
        args: args ?? {},
        toolInfo: response.approvalRequired.tool_info,
        sandboxToolCallId: req.sandbox_tool_call_id,
      });
    }
    if (!isCallToolResponseResult(response)) {
      throw new InvalidMCPUsageError(
        `Tool '${server}/${tool}' requires interactive handling and is not callable from sandbox`,
      );
    }
    return response.result;
  }

  /**
   * Stands in for the deleted sandbox-side check while approvals are off: refuse whatever the
   * default selectors would gate, even for an agent that narrowed `require_approval_for_tools`.
   * Deleted together with the flag.
   */
  private async assertAllowedWithoutApprovals(toolSet: IToolSet, tool: string): Promise<void> {
    const listed = await toolSet.listTools();
    if (isAuthRequired(listed)) {
      // The call below reports the OAuth requirement with the message the script expects.
      return;
    }
    const annotations = listed.result.tools.find(t => t.name === tool)?.annotations;
    if (toolRequiresApproval(tool, annotations, DEFAULT_REQUIRE_APPROVAL_FOR_TOOLS)) {
      throw new InvalidMCPUsageError(
        `Tool '${tool}' on MCP server '${toolSet.name}' is destructive and cannot be called in Code Mode; ` +
          `call it directly so it can go through the user approval flow`,
      );
    }
  }

  /**
   * Hold the reply until the gated call is decided, then answer with what happened.
   *
   * The script's own request is the wait, so there is nothing to poll and no outcome parked on
   * the host for a script that may never ask again. The broker owns the deadline and settles
   * every call it is given, including when the window lapses or the turn ends, so this resolves
   * on its own. An allow is replayed through `callTool` rather than short-circuited, keeping
   * Code Mode on the same path as a direct call.
   */
  private async awaitApproval(params: {
    server: string;
    tool: string;
    args: Record<string, unknown>;
    toolInfo: InternalToolCallInfo;
    sandboxToolCallId: string | undefined;
  }): Promise<unknown> {
    const route = params.sandboxToolCallId === undefined ? undefined : this.execRoutes.get(params.sandboxToolCallId);
    const approvals = route?.approvals ?? null;
    if (route === undefined || approvals === null || params.sandboxToolCallId === undefined) {
      throw new InvalidMCPUsageError(
        `Tool '${params.server}/${params.tool}' needs approval, which cannot be collected for this run; ` +
          `call it directly instead`,
      );
    }
    if (route.outstandingApprovals >= MAX_OUTSTANDING_APPROVALS) {
      throw new InvalidMCPUsageError(
        `Too many Code Mode tool calls are awaiting approval (limit ${String(MAX_OUTSTANDING_APPROVALS)}); ` +
          `await the outstanding ones before calling '${params.server}/${params.tool}'`,
      );
    }

    const { threadId } = route;
    const toolCallId = `call_cm_${randomUUID()}`;
    const toolSet = this.getToolSet(params.server);
    route.outstandingApprovals += 1;
    try {
      const { decision, cause } = await approvals.open({
        threadId,
        toolCallId,
        sandboxSourceToolCallId: params.sandboxToolCallId,
        toolCall: {
          id: toolCallId,
          type: 'function',
          function: { name: params.tool, arguments: JSON.stringify(params.args) },
          tool_info: toToolCallInfo(params.toolInfo),
        },
      });
      if (decision.status === 'deny') {
        // A denial never reaches the MCP server: there is nothing for the tool to do, and the
        // broker closes the card itself, so this only tells the script why it was refused.
        return this.deniedReply({ cause, reason: decision.reason ?? NO_DENIAL_REASON });
      }
      let response: CallToolResponse;
      try {
        response = await toolSet.callTool(
          { name: params.tool, arguments: params.args },
          { approvalDecision: decision, toolCallId, threadId },
        );
      } catch (e) {
        // Only a denial retires its own card in the broker, so an allow whose call then throws
        // would leave an answered card pending for the rest of the turn.
        approvals.reportOutcome({
          toolCallId,
          threadId,
          content: e instanceof Error ? e.message : 'Approved tool call failed',
        });
        throw e;
      }
      return this.reportApproved({
        approvals,
        toolCallId,
        threadId,
        server: params.server,
        tool: params.tool,
        response,
      });
    } catch (e) {
      this.logger.error('Code Mode approved tool call failed', {
        ...extractErrorLogFields(e),
        reportable_error: { error: e },
      });
      throw e;
    } finally {
      route.outstandingApprovals -= 1;
    }
  }

  /**
   * Reports what an approved call produced, so the card closes with exactly what the script saw.
   */
  private reportApproved(params: {
    approvals: CodeModeApprovalHandle;
    toolCallId: string;
    threadId: string;
    server: string;
    tool: string;
    response: CallToolResponse;
  }): CallToolResult {
    if (isCallToolResponseResult(params.response)) {
      params.approvals.reportOutcome({
        toolCallId: params.toolCallId,
        threadId: params.threadId,
        content: forCard(JSON.stringify(params.response.result)),
      });
      return params.response.result;
    }
    const error = new InvalidMCPUsageError(
      `Tool '${params.server}/${params.tool}' requires interactive handling and is not callable from sandbox`,
    );
    params.approvals.reportOutcome({
      toolCallId: params.toolCallId,
      threadId: params.threadId,
      content: error.message,
    });
    throw error;
  }

  private deniedReply(params: { cause: CodeModeDenialCause; reason: string }): CodeModeApprovalDenied {
    return {
      approval_denied: {
        cause: params.cause,
        reason: params.reason,
      },
    };
  }
}
