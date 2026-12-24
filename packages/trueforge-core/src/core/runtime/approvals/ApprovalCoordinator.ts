import type { Logger } from 'winston';
import {
  EventType,
  type MCPServerInitInfo,
  type ToolApprovalPolicy,
  type ToolApprovalPolicyItem,
  type TurnUserEvent,
  type UserToolApprovalEvent,
  type UserToolApprovalPolicyEvent,
  type UserToolResponseEvent,
} from '../../events/schema';
import { ToolSet } from '../../mcp/ToolSet';
import { CodeModeApprovalBroker, type CodeModeApprovalEvent } from '../../sandbox/codeMode/CodeModeApprovalBroker';
import type {
  CodeModeApprovalHandle,
  CodeModeApprovalOutcome,
  CodeModeApprovalRequest,
} from '../../sandbox/codeMode/types';
import type { AgentThread } from '../AgentThread';
import {
  InternalEventType,
  type ApplyUserEventsOutput,
  type InternalApprovalPolicyApplyEvent,
  type ThreadContextAppend,
} from '../AgentThread.types';
import { PROMPT_FOR_APPROVALS, type TurnApprovalDefault } from './turnApprovalPolicy';

/** Used when no sandbox supplied one; a turn with no Code Mode never parks a gated script. */
export const DEFAULT_CODE_MODE_APPROVAL_TIMEOUT_MS = 90_000;

/**
 * The single entity every tool approval goes through, for both kinds of gated call: ordinary tool
 * calls parked by a thread, and Code Mode calls blocked inside a running sandbox script. It owns the
 * turn-level default (prompt/deny), the `allow_session` policy application, the MCP approval-policy
 * registry, and — via a composed {@link CodeModeApprovalBroker} — the Code Mode pending queue.
 *
 * The two kinds keep different representations because they must: an ordinary approval is a pure
 * projection of persisted thread context (so it rebuilds for free), while a Code Mode approval is a
 * live promise the script is blocked on (so it cannot survive a restart and is held in memory). This
 * class hides that split behind one API so the orchestrator never special-cases Code Mode.
 */
export class ApprovalCoordinator implements CodeModeApprovalHandle {
  private readonly codeMode: CodeModeApprovalBroker;
  private readonly agentThreads: Map<string, AgentThread>;
  // Last-seen MCP server init records (by id), patched when an allow-session policy lands.
  private readonly mcpServerInitInfoById = new Map<string, MCPServerInitInfo>();
  private readonly logger: Logger;
  private readonly approvalDefault: TurnApprovalDefault;
  // True once a sandbox has wired Code Mode for this turn. Gates the inline grant below so a turn
  // with no running script behaves exactly as before: a policy only takes effect when `execute`
  // drains it, not the moment `send` accepts it.
  private codeModeEnabled = false;

  constructor(params: {
    agentThreads: Map<string, AgentThread>;
    mcpServers: MCPServerInitInfo[];
    approvalTimeoutMs?: number | undefined;
    logger: Logger;
    approvalDefault?: TurnApprovalDefault | undefined;
  }) {
    this.agentThreads = params.agentThreads;
    this.logger = params.logger.child({ module: 'ApprovalCoordinator' });
    this.approvalDefault = params.approvalDefault ?? PROMPT_FOR_APPROVALS;
    this.codeMode = new CodeModeApprovalBroker({
      approvalTimeoutMs: params.approvalTimeoutMs ?? DEFAULT_CODE_MODE_APPROVAL_TIMEOUT_MS,
    });
    for (const server of params.mcpServers) {
      this.mcpServerInitInfoById.set(server.id, server);
    }
  }

  /** Marks Code Mode live for this turn; called by the sandbox wiring once an exec can park calls. */
  enableCodeMode(): void {
    this.codeModeEnabled = true;
  }

  // ---------------------------------------------------------------------------
  // CodeModeApprovalHandle — the sandbox dispatcher parks gated script calls here.
  // ---------------------------------------------------------------------------

  /** Parks a Code Mode call, or denies it outright when the turn has no interactive approver. */
  open(request: CodeModeApprovalRequest): Promise<CodeModeApprovalOutcome> {
    // Only the sandbox dispatcher calls this, so a parked call means Code Mode is live for the turn.
    this.codeModeEnabled = true;
    if (this.approvalDefault.type === 'deny') {
      return Promise.resolve({
        decision: { status: 'deny', reason: this.approvalDefault.reason },
        cause: 'turn_ended',
      });
    }
    return this.codeMode.open(request);
  }

  reportOutcome(input: { toolCallId: string; threadId: string; content: string }): void {
    this.codeMode.reportOutcome(input);
  }

  closeExec(sandboxSourceToolCallId: string): void {
    this.codeMode.closeExec(sandboxSourceToolCallId);
  }

  // ---------------------------------------------------------------------------
  // Code Mode queue surface the orchestrator drives (no Code Mode types leak out
  // beyond the events it already forwards).
  // ---------------------------------------------------------------------------

  /** Code Mode cards and outcomes buffered since the last pull. */
  drain(): CodeModeApprovalEvent[] {
    return this.codeMode.drain();
  }

  waitForChange(): Promise<void> {
    return this.codeMode.waitForChange();
  }

  /** Denies parked Code Mode calls without closing the turn (a new user message interrupts). */
  cancelPending(reason?: string): void {
    this.codeMode.cancelPending(reason);
  }

  /** Denies everything still parked; the turn is over. */
  close(): void {
    this.codeMode.close();
  }

  /** True when a Code Mode call on this thread awaits a decision, so a decision routes to the broker. */
  ownsCodeMode(input: { threadId: string; toolCallId: string }): boolean {
    return this.codeMode.owns(input);
  }

  /** Keeps the approval-policy registry current from `mcp.initialize` so later grants patch real records. */
  noteMcpServers(servers: readonly MCPServerInitInfo[]): void {
    for (const server of servers) {
      this.mcpServerInitInfoById.set(server.id, server);
    }
  }

  // ---------------------------------------------------------------------------
  // Validation (pure).
  // ---------------------------------------------------------------------------

  /**
   * Every `server_name` must match an approval tool set on some thread. Returns one error string per
   * unknown name (empty when all valid). Applies nothing.
   */
  validateApprovalPolicies(policies: ToolApprovalPolicyItem[]): string[] {
    const knownServerNames = new Set<string>();
    for (const thread of this.agentThreads.values()) {
      for (const toolSet of thread.getToolSets().filter(t => t.supportsApprovals)) {
        knownServerNames.add(toolSet.name);
      }
    }

    const errors: string[] = [];
    policies.forEach((policy, index) => {
      if (!knownServerNames.has(policy.server_name)) {
        errors.push(`policies[${String(index)}]: unknown server_name '${policy.server_name}'`);
      }
    });
    return errors;
  }

  // ---------------------------------------------------------------------------
  // Decisions.
  // ---------------------------------------------------------------------------

  /**
   * Settles a Code Mode approval inline. True when this event was a Code Mode decision the broker
   * owned. Called from `orchestrator.send`, because a script parked on a gated call keeps its thread
   * inside the exec, so the batch never settles and the mailbox never drains — waiting for the drain
   * would leave the call parked until it timed out.
   */
  resolveCodeModeDecision(event: TurnUserEvent): boolean {
    if (event.type !== EventType.USER_TOOL_APPROVAL) {
      return false;
    }
    return (
      this.codeMode.resolve({
        threadId: event.thread_id,
        toolCallIds: [event.tool_call_id],
        decision: event.approval,
      }) > 0
    );
  }

  /**
   * Applies one decision from the orchestrator's mailbox: a Code Mode call settles on the broker; an
   * ordinary call routes into its thread, which re-runs the gated tool. A decision whose tool call is
   * no longer open is dropped — a Code Mode decision replayed from the inbox after a rebuild names a
   * sandbox run that is long gone, and dropping it keeps the rebuild from failing on it.
   */
  *submitDecision(
    event: UserToolApprovalEvent | UserToolResponseEvent,
  ): Generator<ApplyUserEventsOutput, void, unknown> {
    if (this.resolveCodeModeDecision(event)) {
      return;
    }
    const thread = this.agentThreads.get(event.thread_id);
    if (thread?.hasOpenToolCallId(event.tool_call_id) !== true) {
      this.logger.warn('Dropping a decision whose tool call is no longer open', {
        thread_id: event.thread_id,
        tool_call_id: event.tool_call_id,
      });
      return;
    }
    yield* thread.send([event]);
  }

  // ---------------------------------------------------------------------------
  // Allow-session policies.
  // ---------------------------------------------------------------------------

  /**
   * Makes a remembered allow count for Code Mode immediately, for the same reason a decision is
   * settled inline (the script's thread is blocked inside the exec). Only the Code Mode half runs
   * here; the rest of the grant (context appends, MCP patches) still waits for {@link grantPolicies}
   * on the next drain, so what the model sees is unchanged.
   */
  grantPoliciesCodeModeHalf(policies: UserToolApprovalPolicyEvent['policies']): void {
    if (!this.codeModeEnabled) {
      return;
    }
    // Collapse duplicates in one batch with last-write-wins before checking applicability,
    // matching `grantPolicies`.
    const effectiveByServer = new Map<string, Map<string, ToolApprovalPolicyItem>>();
    for (const policy of policies) {
      const serverPolicies = effectiveByServer.get(policy.server_name) ?? new Map<string, ToolApprovalPolicyItem>();
      serverPolicies.set(policy.name, policy);
      effectiveByServer.set(policy.server_name, serverPolicies);
    }
    const asOf = new Date();
    for (const serverPolicies of effectiveByServer.values()) {
      for (const item of serverPolicies.values()) {
        // The gate a script hits is the tool set's own policy, so a later call in the same run is
        // only auto-allowed once this is set.
        for (const thread of this.agentThreads.values()) {
          for (const toolSet of thread.getToolSets()) {
            if (toolSet.supportsApprovals && toolSet.name === item.server_name) {
              toolSet.setApprovalPolicy(item.name, item.policy);
            }
          }
        }
        if (!ToolSet.isPolicyApplicable(item.policy, asOf)) {
          continue;
        }
        this.codeMode.resolve({
          toolCallIds: this.codeMode.pendingIdsForTool({
            serverName: item.server_name,
            toolName: item.name,
          }),
          decision: { status: 'allow' },
        });
      }
    }
  }

  /**
   * Records each policy on its matching tool sets, then resolves any already-pending ordinary
   * approvals the policy now covers. Last write wins for a given (server, tool).
   *
   * Emits one APPROVAL_POLICY_APPLY per policy event that includes:
   *  - per-thread context appends for approvals the policy covers;
   *  - one user.tool_approval per call already waiting on that policy;
   *  - MCP server patches with merged approval policies;
   *  - the policy event itself.
   */
  *grantPolicies(event: UserToolApprovalPolicyEvent): Generator<InternalApprovalPolicyApplyEvent, void, unknown> {
    const policies = event.policies;
    const affectedMcpServers = new Set(policies.map(p => p.server_name));
    const policiesByServer = new Map<string, Record<string, ToolApprovalPolicy>>();
    const context_appends: ThreadContextAppend[] = [];
    const toolApprovalEvents: UserToolApprovalEvent[] = [];

    for (const thread of this.agentThreads.values()) {
      let appliedAny = false;

      for (const policy of policies) {
        for (const toolSet of thread.getToolSets().filter(t => t.supportsApprovals)) {
          if (toolSet.name !== policy.server_name) {
            continue;
          }
          const existing = policiesByServer.get(toolSet.name) ?? {};
          existing[policy.name] = policy.policy;
          policiesByServer.set(toolSet.name, existing);
          appliedAny = true;
        }
      }
      if (!appliedAny) {
        continue;
      }

      const resolved = thread.toPolicyDecisionAppend(
        policiesByServer,
        // Consume time: do not clear pending approvals with a policy that has
        // already expired while queued.
        new Date(),
      );
      if (resolved !== undefined) {
        context_appends.push(resolved.append);
        toolApprovalEvents.push(...resolved.tool_approval_events);
      }
    }

    const mcp_servers_patches: MCPServerInitInfo[] = [];
    for (const record of this.mcpServerInitInfoById.values()) {
      if (!affectedMcpServers.has(record.name)) {
        continue;
      }
      const inbound = policiesByServer.get(record.name);
      const approval_policies =
        inbound === undefined ? record.approval_policies : { ...(record.approval_policies ?? {}), ...inbound };
      mcp_servers_patches.push({ ...record, approval_policies });
    }

    yield {
      type: InternalEventType.APPROVAL_POLICY_APPLY,
      event,
      context_appends,
      tool_approval_events: toolApprovalEvents,
      mcp_servers_patches,
    };

    // Apply the policies to the thread tool sets.
    for (const thread of this.agentThreads.values()) {
      for (const policy of policies) {
        for (const toolSet of thread.getToolSets().filter(t => t.supportsApprovals)) {
          if (toolSet.name !== policy.server_name) {
            continue;
          }
          toolSet.setApprovalPolicy(policy.name, policy.policy);
        }
      }
    }
    // Apply the context appends to the threads.
    for (const append of context_appends) {
      const thread = this.agentThreads.get(append.thread_id);
      if (!thread) {
        throw new Error(`ApprovalCoordinator.grantPolicies: unknown threadId ${append.thread_id}`);
      }
      thread.applyContextAppend(append);
    }
    // Apply the MCP server patches to the MCP server init info.
    for (const server of mcp_servers_patches) {
      this.mcpServerInitInfoById.set(server.id, server);
    }
  }
}
