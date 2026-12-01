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
import type { CodeModeApprovalBroker } from './CodeModeApprovalBroker';
import type {
  CodeModeApprovalDenied,
  CodeModeApprovalPending,
  CodeModeDenialCause,
  CodeModeErrorSource,
  CodeModeReply,
  CodeModeRequest,
} from './types';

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
 * What became of a gated call. A denial is its own outcome rather than a failed one: the tool
 * never ran, which the script reacts to differently from a tool that ran and broke.
 */
type ApprovalOutcome =
  | { status: 'result'; result: CallToolResult }
  | { status: 'denied'; cause: CodeModeDenialCause; reason: string }
  | { status: 'failed'; error: Error };

/**
 * A gated call waiting on a decision. `settled` is null until the outcome is known, and the
 * ticket stops being honored at `expiresAt` whether or not it settled.
 */
interface PendingApproval {
  readonly server: string;
  readonly tool: string;
  readonly expiresAt: number;
  settled: ApprovalOutcome | null;
}

/**
 * Cap on tickets one turn may leave outstanding. Polling retires a ticket, so a script only
 * reaches this by issuing gated calls and ignoring them; past this many unanswered approvals it
 * is spending host memory rather than waiting on a user.
 */
export const MAX_OUTSTANDING_APPROVALS = 32;

/**
 * How long a ticket outlives its approval window. The broker owns the decision deadline and
 * settles the call when it lapses; the script still needs a poll or two to observe that outcome,
 * so the ticket must not vanish underneath it. Past this the entry is only holding a slot.
 */
const TICKET_GRACE_MS = 10_000;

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
 * Shared Code Mode policy leaf: tool routing, authz, error `source`. No NATS/UDS.
 */
export class CodeModeDispatcher {
  private readonly toolSets: Map<string, IToolSet>;
  private readonly approvalsEnabled: boolean;
  private readonly approvalTimeoutMs: number;
  private readonly awaiting = new Map<string, PendingApproval>();
  private readonly approvals: CodeModeApprovalBroker | undefined;
  // One dispatcher serves every concurrent exec, so each script's thread is looked up by the
  // exec id it reports rather than held as a single current value.
  private readonly execThreads = new Map<string, string>();
  private readonly logger: CodeModeLogger;
  private closed = false;

  constructor(params: {
    toolSets: readonly IToolSet[];
    approvalsEnabled: boolean;
    approvalTimeoutMs: number;
    approvals?: CodeModeApprovalBroker | undefined;
    logger: CodeModeLogger;
  }) {
    this.toolSets = new Map();
    for (const server of params.toolSets) {
      this.toolSets.set(server.name, server);
    }
    this.approvalsEnabled = params.approvalsEnabled;
    this.approvalTimeoutMs = params.approvalTimeoutMs;
    this.approvals = params.approvals;
    this.logger = params.logger.child({ module: 'CodeModeDispatcher' });
  }

  /** Called by Sandbox around each exec so bridged calls can name their originating thread. */
  beginExec(params: { sourceToolCallId: string; threadId: string }): void {
    this.execThreads.set(params.sourceToolCallId, params.threadId);
  }

  /** The script is gone once its exec returns, so anything it left waiting is abandoned. */
  endExec(sourceToolCallId: string): void {
    this.execThreads.delete(sourceToolCallId);
    this.approvals?.closeExec(sourceToolCallId);
  }

  close(): void {
    this.closed = true;
    this.awaiting.clear();
    this.execThreads.clear();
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
      case 'await_approval':
        return this.handleAwaitApproval(request);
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
    source_tool_call_id?: string | undefined;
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
      return this.openApproval({
        server,
        tool,
        args: args ?? {},
        toolInfo: response.approvalRequired.tool_info,
        sourceToolCallId: req.source_tool_call_id,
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
   * Hand the script a ticket to poll instead of a result, and register the call with the broker
   * so a user decision can settle it. An allow is replayed through `callTool` rather than
   * short-circuited, keeping Code Mode on the same path as a direct call.
   */
  private openApproval(params: {
    server: string;
    tool: string;
    args: Record<string, unknown>;
    toolInfo: InternalToolCallInfo;
    sourceToolCallId: string | undefined;
  }): CodeModeApprovalPending {
    const now = Date.now();
    this.dropExpired(now);
    if (this.awaiting.size >= MAX_OUTSTANDING_APPROVALS) {
      throw new InvalidMCPUsageError(
        `Too many Code Mode tool calls are awaiting approval (limit ${String(MAX_OUTSTANDING_APPROVALS)}); ` +
          `await the outstanding ones before calling '${params.server}/${params.tool}'`,
      );
    }

    const threadId = params.sourceToolCallId === undefined ? undefined : this.execThreads.get(params.sourceToolCallId);
    if (this.approvals === undefined || params.sourceToolCallId === undefined || threadId === undefined) {
      throw new InvalidMCPUsageError(
        `Tool '${params.server}/${params.tool}' needs approval, which cannot be collected for this run; ` +
          `call it directly instead`,
      );
    }

    const toolCallId = `call_cm_${randomUUID()}`;
    this.awaiting.set(toolCallId, {
      server: params.server,
      tool: params.tool,
      expiresAt: now + this.approvalTimeoutMs + TICKET_GRACE_MS,
      settled: null,
    });

    const toolSet = this.getToolSet(params.server);
    void this.approvals
      .open({
        threadId,
        toolCallId,
        sourceToolCallId: params.sourceToolCallId,
        toolCall: {
          id: toolCallId,
          type: 'function',
          function: { name: params.tool, arguments: JSON.stringify(params.args) },
          tool_info: toToolCallInfo(params.toolInfo),
        },
      })
      .then(async ({ decision, cause }) => {
        if (decision.status === 'deny') {
          this.settleDenied({ toolCallId, threadId, cause, reason: decision.reason });
          return;
        }
        const response = await toolSet.callTool(
          { name: params.tool, arguments: params.args },
          { approvalDecision: decision, toolCallId, threadId },
        );
        this.settleApproval({ toolCallId, threadId, server: params.server, tool: params.tool, response });
      })
      .catch((e: unknown) => {
        const entry = this.awaiting.get(toolCallId);
        if (entry?.settled === null) {
          entry.settled = {
            status: 'failed',
            error: e instanceof Error ? e : new Error('Approved tool call failed'),
          };
        }
        this.logger.error('Code Mode approved tool call failed', {
          ...extractErrorLogFields(e),
          reportable_error: { error: e },
        });
      });

    return { approval_pending: { tool_call_id: toolCallId } };
  }

  /**
   * Record the outcome for the polling script, and report the same outcome to the broker so the
   * card closes with exactly what the script saw.
   */
  private settleApproval(params: {
    toolCallId: string;
    threadId: string;
    server: string;
    tool: string;
    response: CallToolResponse;
  }): void {
    const entry = this.awaiting.get(params.toolCallId);
    // Gone already means the exec ended or the ticket expired; the script is no longer listening.
    if (entry?.settled !== null) {
      return;
    }
    if (isCallToolResponseResult(params.response)) {
      entry.settled = { status: 'result', result: params.response.result };
      this.approvals?.reportOutcome({
        toolCallId: params.toolCallId,
        threadId: params.threadId,
        content: JSON.stringify(params.response.result),
      });
      return;
    }
    const error = new InvalidMCPUsageError(
      `Tool '${params.server}/${params.tool}' requires interactive handling and is not callable from sandbox`,
    );
    entry.settled = { status: 'failed', error };
    this.approvals?.reportOutcome({
      toolCallId: params.toolCallId,
      threadId: params.threadId,
      content: error.message,
    });
  }

  /**
   * A denial never reaches the MCP server, so it is settled here rather than replayed through
   * `callTool`: there is nothing for the tool to do, and the script is told why it was refused.
   */
  private settleDenied(params: {
    toolCallId: string;
    threadId: string;
    cause: CodeModeDenialCause;
    reason: string | undefined;
  }): void {
    const entry = this.awaiting.get(params.toolCallId);
    if (entry?.settled !== null) {
      return;
    }
    const reason = params.reason ?? 'no reason provided';
    entry.settled = { status: 'denied', cause: params.cause, reason };
    this.approvals?.reportOutcome({
      toolCallId: params.toolCallId,
      threadId: params.threadId,
      content: JSON.stringify({ denied: true, cause: params.cause, reason }),
    });
  }

  /** Expiry is lazy: a script that walks away leaves its tickets to the next opener. */
  private dropExpired(now: number): void {
    for (const [toolCallId, pending] of this.awaiting) {
      if (pending.expiresAt <= now) {
        this.awaiting.delete(toolCallId);
      }
    }
  }

  private handleAwaitApproval(req: { tool_call_id: string }): Promise<unknown> {
    const pending = this.awaiting.get(req.tool_call_id);
    if (pending === undefined) {
      return Promise.reject(new InvalidMCPUsageError(`Unknown approval for tool call '${req.tool_call_id}'`));
    }
    if (pending.expiresAt <= Date.now()) {
      this.awaiting.delete(req.tool_call_id);
      // The broker normally settles the call at the window; reaching here means the script
      // stopped polling long enough for the ticket itself to lapse.
      return Promise.resolve(
        this.deniedReply({
          toolCallId: req.tool_call_id,
          cause: 'expired',
          reason: `No decision arrived for '${pending.server}/${pending.tool}' within ${String(this.approvalTimeoutMs)}ms.`,
        }),
      );
    }
    if (pending.settled === null) {
      return Promise.resolve({ approval_pending: { tool_call_id: req.tool_call_id } });
    }
    const settled = pending.settled;
    this.awaiting.delete(req.tool_call_id);
    switch (settled.status) {
      case 'result':
        return Promise.resolve(settled.result);
      case 'denied':
        return Promise.resolve(
          this.deniedReply({ toolCallId: req.tool_call_id, cause: settled.cause, reason: settled.reason }),
        );
      case 'failed':
        return Promise.reject(settled.error);
    }
  }

  private deniedReply(params: {
    toolCallId: string;
    cause: CodeModeDenialCause;
    reason: string;
  }): CodeModeApprovalDenied {
    return {
      approval_denied: {
        tool_call_id: params.toolCallId,
        cause: params.cause,
        reason: params.reason,
      },
    };
  }
}
