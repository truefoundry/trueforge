import {
  EventType,
  newEventId,
  type ApprovalDecision,
  type ToolApprovalRequiredEvent,
  type ToolResponseEvent,
} from '../../events/schema';
import type { EnrichedToolCall } from '../../llm/LLMTypes';
import {
  elapsedSeconds,
  getOperationMetrics,
  type CodeModeApprovalWaitOutcome,
} from '../../observability/operationMetrics';
import { signalable, type Signalable } from '../../util/promiseUtils';
import {
  NO_DENIAL_REASON,
  type CodeModeApprovalHandle,
  type CodeModeApprovalOutcome,
  type CodeModeApprovalRequest,
  type CodeModeDenialCause,
} from './types';

/**
 * Both kinds of event the broker produces, so one orchestrator loop covers them: a batch of
 * cards for one exec, and the outcome that closes a single card.
 */
export type CodeModeApprovalEvent = ToolApprovalRequiredEvent | ToolResponseEvent;

export const EXEC_CLOSED_DENIAL_REASON = 'The sandbox run that requested this call has ended.';
export const TURN_CLOSED_DENIAL_REASON = 'The turn ended before this call was approved.';
export const EXPIRED_DENIAL_REASON = 'No decision arrived before the approval deadline.';

/**
 * One gated call awaiting a decision. `expiresAt` is null until the batch carrying this call is
 * drained, because the deadline the client sees is stamped at emit and must be the same number.
 */
interface PendingEntry {
  readonly request: CodeModeApprovalRequest;
  readonly settle: (outcome: CodeModeApprovalOutcome) => void;
  /** `performance.now()` at park, so the wait metric covers the whole time the script was blocked. */
  readonly openedMs: number;
  expiresAt: number | null;
}

function waitOutcomeOf(outcome: CodeModeApprovalOutcome): CodeModeApprovalWaitOutcome {
  if (outcome.status !== 'decided') {
    return outcome.status;
  }
  return outcome.decision.status === 'allow' ? 'allowed' : 'denied_by_user';
}

/** Why the call did not run, for its card. Undefined when it was allowed. */
function refusalOf(outcome: CodeModeApprovalOutcome): { cause: CodeModeDenialCause; reason: string } | undefined {
  if (outcome.status !== 'decided') {
    return { cause: outcome.status, reason: outcome.reason };
  }
  if (outcome.decision.status === 'allow') {
    return undefined;
  }
  return { cause: 'user', reason: outcome.decision.reason ?? NO_DENIAL_REASON };
}

/**
 * Sandbox-owned registry for Code Mode tool approvals. Owns the pending calls,
 * batches them into `tool.approval_required` events per exec, and settles the promise the
 * sandbox dispatcher is blocked on.
 *
 * Exposes `drain` + `waitForChange` rather than an async generator: `mergeAsyncGenerators` only
 * completes once every source is done, so a long-lived generator here would hold open the batch
 * it was merged into.
 */
export class CodeModeApprovalBroker implements CodeModeApprovalHandle {
  private readonly approvalTimeoutMs: number;
  private readonly pending = new Map<string, PendingEntry>();
  /** Opened but not yet emitted, in open order, so a batch keeps the script's own ordering. */
  private readonly undrained: string[] = [];
  private readonly outcomes: ToolResponseEvent[] = [];
  private readonly changed: Signalable = signalable();
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(params: { approvalTimeoutMs: number }) {
    this.approvalTimeoutMs = params.approvalTimeoutMs;
  }

  /** Registers one call and returns the promise the dispatcher awaits. */
  open(request: CodeModeApprovalRequest): Promise<CodeModeApprovalOutcome> {
    if (this.closed) {
      return Promise.resolve({ status: 'turn_ended', reason: TURN_CLOSED_DENIAL_REASON });
    }
    return new Promise<CodeModeApprovalOutcome>(resolve => {
      this.pending.set(request.toolCallId, {
        request,
        settle: resolve,
        openedMs: performance.now(),
        expiresAt: null,
      });
      getOperationMetrics()?.recordCodeModePendingApprovals({ delta: 1 });
      this.undrained.push(request.toolCallId);
      this.changed.notify();
    });
  }

  /**
   * True when `threadId` owns a pending call with `toolCallId`, so `send` validates that the
   * decision came back against the thread whose exec raised the card.
   */
  owns(input: { threadId: string; toolCallId: string }): boolean {
    const entry = this.pending.get(input.toolCallId);
    return entry?.request.threadId === input.threadId;
  }

  /**
   * Settles the named calls with a person's decision. Called inline from `orchestrator.send`,
   * because the mailbox drain cannot run while a thread is blocked inside a tool call. When
   * `threadId` is supplied, only entries owned by that thread are settled. Returns how many were.
   */
  resolve(input: {
    toolCallIds: readonly string[];
    decision: ApprovalDecision;
    threadId?: string | undefined;
  }): number {
    return this.settle({
      toolCallIds: input.toolCallIds,
      outcome: { status: 'decided', decision: input.decision },
      threadId: input.threadId,
    });
  }

  private settle(input: {
    toolCallIds: readonly string[];
    outcome: CodeModeApprovalOutcome;
    threadId?: string | undefined;
  }): number {
    const { outcome } = input;
    let settled = 0;
    for (const toolCallId of input.toolCallIds) {
      const entry = this.pending.get(toolCallId);
      if (entry === undefined) {
        continue;
      }
      if (input.threadId !== undefined && entry.request.threadId !== input.threadId) {
        continue;
      }
      this.pending.delete(toolCallId);
      const metrics = getOperationMetrics();
      metrics?.recordCodeModePendingApprovals({ delta: -1 });
      metrics?.recordCodeModeApprovalWait({
        outcome: waitOutcomeOf(outcome),
        durationSeconds: elapsedSeconds(entry.openedMs),
      });
      this.closeCard(entry, outcome);
      entry.settle(outcome);
      settled += 1;
    }
    if (settled > 0) {
      this.rescheduleExpiry();
      this.changed.notify();
    }
    return settled;
  }

  /**
   * Retires the card for a call that has just been settled.
   *
   * A call that was not allowed is reported here rather than by the dispatcher: the dispatcher
   * settles on a promise continuation, which can run after the orchestrator stopped draining, and an outcome queued
   * then never reaches the client, leaving the card pending for the rest of the session.
   *
   * A call settled before its card was drained drops the card instead, so the client is never
   * shown a call it cannot act on, nor an outcome that closes nothing.
   */
  private closeCard(entry: PendingEntry, outcome: CodeModeApprovalOutcome): void {
    if (entry.expiresAt === null) {
      const queued = this.undrained.indexOf(entry.request.toolCallId);
      if (queued !== -1) {
        this.undrained.splice(queued, 1);
      }
      return;
    }
    const refusal = refusalOf(outcome);
    if (refusal === undefined) {
      return;
    }
    this.reportOutcome({
      toolCallId: entry.request.toolCallId,
      threadId: entry.request.threadId,
      content: JSON.stringify({
        denied: true,
        ...refusal,
      }),
    });
  }

  /**
   * Other ids waiting on the same MCP tool, so a remembered allow settles everything already
   * on screen for it across threads. A plain approve-once settles only the one card it named.
   */
  pendingIdsForTool(input: { serverName: string; toolName: string }): string[] {
    const ids: string[] = [];
    for (const [toolCallId, entry] of this.pending) {
      const info = entry.request.toolCall.tool_info;
      if (info.type === 'mcp' && info.server_name === input.serverName && info.name === input.toolName) {
        ids.push(toolCallId);
      }
    }
    return ids;
  }

  /**
   * Queues the settled call's result so the card resolves into a completed tool call. This is a
   * transcript and UI event only: the model reads whatever the script prints, so this must never
   * reach the thread's tool messages or the provider sees a tool result with no matching call.
   */
  reportOutcome(input: { toolCallId: string; threadId: string; content: string }): void {
    if (this.closed) {
      return;
    }
    this.outcomes.push({
      type: EventType.TOOL_RESPONSE,
      id: newEventId(),
      created_at: new Date().toISOString(),
      thread_id: input.threadId,
      tool_call_id: input.toolCallId,
      content: input.content,
    });
    this.changed.notify();
  }

  /**
   * Everything that happened since the last pull. Cards are grouped per exec, since the event
   * names a single `sandbox_source_tool_call_id` and carries one deadline for all of them. Cards come
   * before outcomes, so an outcome never arrives ahead of the card it closes.
   */
  drain(): CodeModeApprovalEvent[] {
    const events: CodeModeApprovalEvent[] = [...this.batchUndrained()];
    events.push(...this.outcomes);
    this.outcomes.length = 0;
    return events;
  }

  waitForChange(): Promise<void> {
    return this.changed.wait();
  }

  /** Closing the exec closes its approvals: the script is gone, so nothing can observe a result. */
  closeExec(sandboxSourceToolCallId: string): void {
    const ids = [...this.pending]
      .filter(([, entry]) => entry.request.sandboxSourceToolCallId === sandboxSourceToolCallId)
      .map(([toolCallId]) => toolCallId);
    this.settle({ toolCallIds: ids, outcome: { status: 'run_ended', reason: EXEC_CLOSED_DENIAL_REASON } });
  }

  /**
   * Ends the wait of every currently parked call without permanently closing the broker, used when
   * `send(UserMessage[])` prepares or interrupts an orchestrator before `execute()` runs.
   */
  cancelPending(reason: string = TURN_CLOSED_DENIAL_REASON): void {
    if (this.expiryTimer !== null) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    this.settle({ toolCallIds: [...this.pending.keys()], outcome: { status: 'turn_ended', reason } });
  }

  /** Ends every wait, so a cancelled or settled turn cannot leave a script blocked. */
  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.cancelPending(TURN_CLOSED_DENIAL_REASON);
    this.undrained.length = 0;
    this.outcomes.length = 0;
  }

  /**
   * One event per exec. The deadline is stamped here rather than at `open`, so every card in a
   * batch counts down against the same number the client was told.
   */
  private batchUndrained(): ToolApprovalRequiredEvent[] {
    if (this.undrained.length === 0) {
      return [];
    }
    const expiresAt = Date.now() + this.approvalTimeoutMs;
    const byExec = new Map<string, { threadId: string; toolCalls: EnrichedToolCall[] }>();
    for (const toolCallId of this.undrained) {
      const entry = this.pending.get(toolCallId);
      if (entry === undefined) {
        continue;
      }
      entry.expiresAt = expiresAt;
      const { sandboxSourceToolCallId, threadId, toolCall } = entry.request;
      const batch = byExec.get(sandboxSourceToolCallId);
      if (batch === undefined) {
        byExec.set(sandboxSourceToolCallId, { threadId, toolCalls: [toolCall] });
        continue;
      }
      batch.toolCalls.push(toolCall);
    }
    this.undrained.length = 0;
    this.rescheduleExpiry();
    const createdAt = new Date().toISOString();
    const expiresAtIso = new Date(expiresAt).toISOString();
    return [...byExec].map(([sandboxSourceToolCallId, batch]) => ({
      type: EventType.TOOL_APPROVAL_REQUIRED,
      id: newEventId(),
      created_at: createdAt,
      thread_id: batch.threadId,
      sandbox_source_tool_call_id: sandboxSourceToolCallId,
      expires_at: expiresAtIso,
      tool_calls: batch.toolCalls,
    }));
  }

  /**
   * One timer on the earliest deadline, rather than one per entry. The orchestrator parks on
   * `waitForChange`, so expiry has to wake it rather than wait for the next drain.
   */
  private rescheduleExpiry(): void {
    if (this.expiryTimer !== null) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    if (this.closed) {
      return;
    }
    let earliest: number | null = null;
    for (const entry of this.pending.values()) {
      if (entry.expiresAt !== null && (earliest === null || entry.expiresAt < earliest)) {
        earliest = entry.expiresAt;
      }
    }
    if (earliest === null) {
      return;
    }
    this.expiryTimer = setTimeout(
      () => {
        this.expiryTimer = null;
        this.expireDue();
      },
      Math.max(0, earliest - Date.now()),
    );
    // A waiting approval must not be the reason the process stays alive.
    this.expiryTimer.unref();
  }

  /**
   * Expiry ends the wait rather than killing the sandbox, so the script sees a timed-out
   * answer and the turn survives with any already-approved calls in the batch intact.
   *
   * TODO: Expiry is not a denial. Stop reporting it to the script as `ToolCallDenied`, and end the
   * turn when an approval expires instead of letting the script carry on.
   */
  private expireDue(): void {
    const now = Date.now();
    const due = [...this.pending]
      .filter(([, entry]) => entry.expiresAt !== null && entry.expiresAt <= now)
      .map(([toolCallId]) => toolCallId);
    this.settle({ toolCallIds: due, outcome: { status: 'expired', reason: EXPIRED_DENIAL_REASON } });
    if (due.length === 0) {
      this.rescheduleExpiry();
    }
  }
}
