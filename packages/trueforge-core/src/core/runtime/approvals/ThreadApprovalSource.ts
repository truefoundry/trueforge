import type { Logger } from 'winston';
import { AgentHarnessError } from '../../errors';
import type { ToolApprovalPolicy, ToolApprovalPolicyItem, UserToolApprovalEvent } from '../../events/schema';
import type { AgentThread } from '../AgentThread';
import type { ApplyUserEventsOutput, ThreadContextAppend } from '../AgentThread.types';
import type { ApprovalDecisionEvent, ApprovalSource, ApprovalStreamEvent, PolicyCoverage } from './ApprovalSource';

/**
 * Approvals backed by persisted thread context. A pending approval is a projection of the thread's
 * committed context (so it rebuilds for free), a decision is applied by re-running the gated tool
 * through `thread.send`, and a session policy covers calls already waiting in context. Nothing is
 * held in memory, so the out-of-band stream and turn-lifecycle hooks are no-ops: a thread's card
 * rides its own execution, and a parked approval simply stays in context across barge-in and restart.
 */
export class ThreadApprovalSource implements ApprovalSource {
  private readonly threads: Map<string, AgentThread>;
  private readonly logger: Logger;

  constructor(params: { threads: Map<string, AgentThread>; logger: Logger }) {
    this.threads = params.threads;
    this.logger = params.logger.child({ module: 'ThreadApprovalSource' });
  }

  owns(ref: { threadId: string; toolCallId: string }): boolean {
    return this.threads.get(ref.threadId)?.hasOpenToolCallId(ref.toolCallId) === true;
  }

  settlesInFlight(): boolean {
    return false;
  }

  knownApprovalServers(): Iterable<string> {
    const names = new Set<string>();
    for (const thread of this.threads.values()) {
      for (const toolSet of thread.getToolSets().filter(t => t.supportsApprovals)) {
        names.add(toolSet.name);
      }
    }
    return names;
  }

  validateDecisions(input: { messages: ApprovalDecisionEvent[]; queued: ApprovalDecisionEvent[] }): string[] {
    const errors: string[] = [];
    // Validate each thread's whole batch together: committed context plus decisions already queued
    // this turn plus the new ones.
    const grouped = new Map<string, ApprovalDecisionEvent[]>();
    for (const event of input.queued) {
      const queued = grouped.get(event.thread_id) ?? [];
      queued.push(event);
      grouped.set(event.thread_id, queued);
    }

    const affectedThreads = new Set<string>();
    for (const msg of input.messages) {
      if (!this.threads.has(msg.thread_id)) {
        errors.push(`unknown thread_id: ${msg.thread_id}`);
        continue;
      }
      const batch = grouped.get(msg.thread_id) ?? [];
      batch.push(msg);
      grouped.set(msg.thread_id, batch);
      affectedThreads.add(msg.thread_id);
    }

    for (const threadId of affectedThreads) {
      const thread = this.threads.get(threadId);
      if (!thread) {
        throw new Error(`ThreadApprovalSource.validateDecisions: unknown threadId ${threadId}`);
      }
      try {
        thread.validateSendInput(grouped.get(threadId) ?? []);
      } catch (e) {
        if (e instanceof AgentHarnessError && e.code === 'invalid_send_input') {
          errors.push(`thread ${threadId}: ${e.message}`);
        } else {
          throw e;
        }
      }
    }
    return errors;
  }

  *applyDecision(event: ApprovalDecisionEvent): Generator<ApplyUserEventsOutput, void, unknown> {
    const thread = this.threads.get(event.thread_id);
    if (thread?.hasOpenToolCallId(event.tool_call_id) !== true) {
      // The coordinator only routes decisions it found an owner for, so this is defensive.
      this.logger.warn('Dropping a decision whose tool call is no longer open', {
        thread_id: event.thread_id,
        tool_call_id: event.tool_call_id,
      });
      return;
    }
    yield* thread.send([event]);
  }

  prepareCoveredByPolicy(policies: ToolApprovalPolicyItem[], asOf: Date): PolicyCoverage {
    const policiesByServer = this.policiesByKnownServer(policies);
    const context_appends: ThreadContextAppend[] = [];
    const tool_approval_events: UserToolApprovalEvent[] = [];
    for (const thread of this.threads.values()) {
      const resolved = thread.toPolicyDecisionAppend(policiesByServer, asOf);
      if (resolved !== undefined) {
        context_appends.push(resolved.append);
        tool_approval_events.push(...resolved.tool_approval_events);
      }
    }
    return { context_appends, tool_approval_events };
  }

  applyPolicy(policies: ToolApprovalPolicyItem[], contextAppends: ThreadContextAppend[]): void {
    // Commit the policy to the matching approval tool sets so later calls auto-resolve against it.
    for (const thread of this.threads.values()) {
      for (const policy of policies) {
        for (const toolSet of thread.getToolSets().filter(t => t.supportsApprovals)) {
          if (toolSet.name === policy.server_name) {
            toolSet.setApprovalPolicy(policy.name, policy.policy);
          }
        }
      }
    }
    // Commit the appends this source prepared for calls the policy already covered.
    for (const append of contextAppends) {
      const thread = this.threads.get(append.thread_id);
      if (!thread) {
        throw new Error(`ThreadApprovalSource.applyPolicy: unknown threadId ${append.thread_id}`);
      }
      thread.applyContextAppend(append);
    }
  }

  drainPending(): ApprovalStreamEvent[] {
    return [];
  }

  waitForChange(): Promise<void> {
    // A thread's approvals are durable and its cards ride its execution stream; nothing to wait on.
    return new Promise<void>(() => {});
  }

  cancelPending(): void {
    // A parked thread approval stays in context across a new user message; nothing to cancel.
  }

  close(): void {
    // Durable approvals need no teardown; they rebuild from context on the next turn.
  }

  /** Group the batch by server, keeping only servers this source gates, with last-write-wins per tool. */
  private policiesByKnownServer(policies: ToolApprovalPolicyItem[]): Map<string, Record<string, ToolApprovalPolicy>> {
    const known = new Set(this.knownApprovalServers());
    const byServer = new Map<string, Record<string, ToolApprovalPolicy>>();
    for (const policy of policies) {
      if (!known.has(policy.server_name)) {
        continue;
      }
      const existing = byServer.get(policy.server_name) ?? {};
      existing[policy.name] = policy.policy;
      byServer.set(policy.server_name, existing);
    }
    return byServer;
  }
}
