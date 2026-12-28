import type {
  ToolApprovalPolicyItem,
  ToolApprovalRequiredEvent,
  ToolResponseEvent,
  UserToolApprovalEvent,
  UserToolResponseEvent,
} from '../../events/schema';
import type { ApplyUserEventsOutput, ThreadContextAppend } from '../AgentThread.types';

/** A user decision on one gated call. */
export type ApprovalDecisionEvent = UserToolApprovalEvent | UserToolResponseEvent;

/** A card or outcome a source surfaces out-of-band (i.e. not through thread execution). */
export type ApprovalStreamEvent = ToolApprovalRequiredEvent | ToolResponseEvent;

/** What a source contributes to the `APPROVAL_POLICY_APPLY` envelope for the calls a policy covers. */
export interface PolicyCoverage {
  context_appends: ThreadContextAppend[];
  tool_approval_events: UserToolApprovalEvent[];
}

/**
 * Something that holds pending tool approvals and knows how to settle them. The coordinator keeps a
 * list of these and does nothing kind-specific: it finds the source that owns a pending call, asks it
 * to validate and apply a decision, and fans policy/lifecycle calls out across all of them.
 *
 * Implementations differ only in their backing — a thread source is a projection of persisted
 * context (durable, rebuilds for free), a Code Mode source is a set of live in-memory promises — and
 * that difference never leaves the implementation.
 */
export interface ApprovalSource {
  /** True when this source holds a pending approval for `(threadId, toolCallId)`. */
  owns(ref: { threadId: string; toolCallId: string }): boolean;

  /**
   * True when this source's waiters live in memory, so a session policy has to be applied the moment
   * `send` accepts it (the waiter is blocked and the mailbox will not drain until it is answered)
   * rather than deferred to the next `execute` drain.
   */
  settlesInFlight(): boolean;

  /** Approval server names this source can gate, so a policy for an unknown server fails closed. */
  knownApprovalServers(): Iterable<string>;

  /**
   * Validate the decisions addressed to this source against committed state and the `queued` decisions
   * already accepted this turn. One error string per problem; empty when all are valid. Mutates nothing.
   */
  validateDecisions(input: { messages: ApprovalDecisionEvent[]; queued: ApprovalDecisionEvent[] }): string[];

  /** Apply one decision this source owns, yielding anything that must be persisted. */
  applyDecision(event: ApprovalDecisionEvent): Generator<ApplyUserEventsOutput, void, unknown>;

  /** The calls this source holds that `policies` now cover, for the policy envelope. Mutates nothing. */
  prepareCoveredByPolicy(policies: ToolApprovalPolicyItem[], asOf: Date): PolicyCoverage;

  /** Commit `policies` (and any prepared appends) to this source's state, settling what they cover. */
  applyPolicy(policies: ToolApprovalPolicyItem[], contextAppends: ThreadContextAppend[]): void;

  /** Cards and outcomes buffered since the last pull (empty for sources whose cards ride execution). */
  drainPending(): ApprovalStreamEvent[];

  /** Resolves when `drainPending` may have new items (never, for sources that produce none). */
  waitForChange(): Promise<void>;

  /** Deny everything pending without ending the turn (a new user message interrupts). */
  cancelPending(reason?: string): void;

  /** Deny everything still pending; the turn is over. */
  close(): void;
}
