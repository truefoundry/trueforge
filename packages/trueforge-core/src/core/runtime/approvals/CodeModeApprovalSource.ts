import { EventType, type ToolApprovalPolicyItem } from '../../events/schema';
import { ToolSet } from '../../mcp/ToolSet';
import { CodeModeApprovalBroker } from '../../sandbox/codeMode/CodeModeApprovalBroker';
import type {
  CodeModeApprovalHandle,
  CodeModeApprovalHost,
  CodeModeApprovalOutcome,
  CodeModeApprovalRequest,
} from '../../sandbox/codeMode/types';
import type { ApplyUserEventsOutput, ThreadContextAppend } from '../AgentThread.types';
import type { ApprovalDecisionEvent, ApprovalSource, ApprovalStreamEvent, PolicyCoverage } from './ApprovalSource';

/** Used when no sandbox supplied one; a turn with no Code Mode never parks a gated script. */
export const DEFAULT_CODE_MODE_APPROVAL_TIMEOUT_MS = 90_000;

/**
 * Approvals backed by live in-memory promises. Each gated Code Mode call parks a blocked exec on the
 * broker, so a decision settles that promise directly (yielding nothing to persist) and a remembered
 * allow has to settle the moment it lands — the script's thread is stuck inside the exec, so the
 * mailbox never drains to apply it later. Cards and outcomes ride the out-of-band stream because
 * there is no thread execution to carry them. Everything dies with the turn, which is why the whole
 * set is cancelled on barge-in and closed when the turn ends.
 *
 * Also the {@link CodeModeApprovalHandle} the sandbox dispatcher routes gated calls onto; it
 * self-registers into the sandbox host the moment it is built.
 */
export class CodeModeApprovalSource implements ApprovalSource, CodeModeApprovalHandle {
  private readonly broker: CodeModeApprovalBroker;

  constructor(params: { host: CodeModeApprovalHost }) {
    this.broker = new CodeModeApprovalBroker({
      approvalTimeoutMs: params.host.codeModeApprovalTimeoutMs ?? DEFAULT_CODE_MODE_APPROVAL_TIMEOUT_MS,
    });
    // Become the handle the sandbox's exec routes parked calls onto. Done in the constructor so a
    // fully built source is what escapes to the sandbox; the sandbox only stores it and calls back no
    // earlier than the first gated script call.
    params.host.setCodeModeApprovals(this);
  }

  // --- CodeModeApprovalHandle: the sandbox-dispatcher-facing contract ---

  open(request: CodeModeApprovalRequest): Promise<CodeModeApprovalOutcome> {
    return this.broker.open(request);
  }

  reportOutcome(input: { toolCallId: string; threadId: string; content: string }): void {
    this.broker.reportOutcome(input);
  }

  closeExec(sandboxSourceToolCallId: string): void {
    this.broker.closeExec(sandboxSourceToolCallId);
  }

  // --- ApprovalSource ---

  owns(ref: { threadId: string; toolCallId: string }): boolean {
    return this.broker.owns(ref);
  }

  settlesInFlight(): boolean {
    return true;
  }

  knownApprovalServers(): Iterable<string> {
    // Code Mode gates calls to servers the thread tool sets already own; it defines none of its own.
    return [];
  }

  validateDecisions(): string[] {
    // The coordinator validates decisions aimed at an in-flight source itself (duplicate/type checks);
    // there is no committed state here to validate against.
    return [];
  }

  *applyDecision(event: ApprovalDecisionEvent): Generator<ApplyUserEventsOutput, void, unknown> {
    if (event.type !== EventType.USER_TOOL_APPROVAL) {
      // An in-flight source only ever settles an explicit approval; a tool.response has no meaning here.
      return;
    }
    this.broker.resolve({
      threadId: event.thread_id,
      toolCallIds: [event.tool_call_id],
      decision: event.approval,
    });
  }

  prepareCoveredByPolicy(): PolicyCoverage {
    // A parked exec carries no persisted context, so a policy contributes nothing to the envelope.
    return { context_appends: [], tool_approval_events: [] };
  }

  applyPolicy(policies: ToolApprovalPolicyItem[], _contextAppends: ThreadContextAppend[]): void {
    // Settle any parked call the policy now covers. Collapse duplicates in the batch with
    // last-write-wins before checking applicability, matching the durable grant.
    const effectiveByServer = new Map<string, Map<string, ToolApprovalPolicyItem>>();
    for (const policy of policies) {
      const serverPolicies = effectiveByServer.get(policy.server_name) ?? new Map<string, ToolApprovalPolicyItem>();
      serverPolicies.set(policy.name, policy);
      effectiveByServer.set(policy.server_name, serverPolicies);
    }
    const asOf = new Date();
    for (const serverPolicies of effectiveByServer.values()) {
      for (const item of serverPolicies.values()) {
        if (!ToolSet.isPolicyApplicable(item.policy, asOf)) {
          continue;
        }
        this.broker.resolve({
          toolCallIds: this.broker.pendingIdsForTool({ serverName: item.server_name, toolName: item.name }),
          decision: { status: 'allow' },
        });
      }
    }
  }

  drainPending(): ApprovalStreamEvent[] {
    return this.broker.drain();
  }

  waitForChange(): Promise<void> {
    return this.broker.waitForChange();
  }

  cancelPending(reason?: string): void {
    if (reason === undefined) {
      this.broker.cancelPending();
    } else {
      this.broker.cancelPending(reason);
    }
  }

  close(): void {
    this.broker.close();
  }
}
