import type { Logger } from 'winston';
import {
  EventType,
  type MCPServerInitInfo,
  type ToolApprovalPolicy,
  type ToolApprovalPolicyItem,
  type UserToolApprovalEvent,
  type UserToolApprovalPolicyEvent,
} from '../../events/schema';
import {
  InternalEventType,
  type ApplyUserEventsOutput,
  type InternalApprovalPolicyApplyEvent,
  type ThreadContextAppend,
} from '../AgentThread.types';
import type { ApprovalDecisionEvent, ApprovalSource, ApprovalStreamEvent } from './ApprovalSource';

/**
 * The single entity every tool approval goes through. It owns no approval logic of its own: each
 * kind of approval is an {@link ApprovalSource} that registers itself, and the coordinator only finds
 * the source that holds a pending call, asks it to validate and apply a decision, and fans
 * policy/stream/lifecycle calls out across every source. It stays unaware of what any particular
 * source is backed by (persisted thread context, live promises, a database, …).
 */
export class ApprovalCoordinator {
  private readonly sources: ApprovalSource[] = [];
  // Last-seen MCP server init records (by id), patched when an allow-session policy lands.
  private readonly mcpServerInitInfoById = new Map<string, MCPServerInitInfo>();
  private readonly logger: Logger;

  constructor(params: { mcpServers: MCPServerInitInfo[]; logger: Logger }) {
    this.logger = params.logger.child({ module: 'ApprovalCoordinator' });
    for (const server of params.mcpServers) {
      this.mcpServerInitInfoById.set(server.id, server);
    }
  }

  /** Adds a source. Order only affects which source is asked first; ownership is exclusive per call. */
  register(source: ApprovalSource): void {
    this.sources.push(source);
  }

  /** Keeps the approval-policy registry current from `mcp.initialize` so later grants patch real records. */
  noteMcpServers(servers: readonly MCPServerInitInfo[]): void {
    for (const server of servers) {
      this.mcpServerInitInfoById.set(server.id, server);
    }
  }

  /**
   * Every `server_name` must be gated by some source. Returns one error string per unknown name
   * (empty when all valid). Applies nothing.
   */
  validateApprovalPolicies(policies: ToolApprovalPolicyItem[]): string[] {
    const knownServerNames = this.knownApprovalServers();
    const errors: string[] = [];
    policies.forEach((policy, index) => {
      if (!knownServerNames.has(policy.server_name)) {
        errors.push(`policies[${String(index)}]: unknown server_name '${policy.server_name}'`);
      }
    });
    return errors;
  }

  /**
   * Validate decisions against committed state and the decisions already queued this turn. Returns
   * every error plus the ids of decisions an in-flight source owns — `send` settles those inline and
   * must not queue them, even if their waiter settles on its own while the batch is persisting. Pure.
   */
  validateDecisions(input: { messages: ApprovalDecisionEvent[]; queued: ApprovalDecisionEvent[] }): {
    errors: string[];
    inFlightDecisionIds: Set<string>;
  } {
    const errors: string[] = [];
    const inFlightDecisionIds = new Set<string>();
    const inFlightSources = this.sources.filter(source => source.settlesInFlight());
    // A duplicate decision for the same in-flight call in one batch is rejected up front.
    const seenByInFlight = new Map<ApprovalSource, Set<string>>();
    const rest: ApprovalDecisionEvent[] = [];

    for (const msg of input.messages) {
      // Only an explicit approval settles an in-flight call; a tool.response falls through so the
      // owning durable source can reject it against its committed state.
      const owner =
        msg.type === EventType.USER_TOOL_APPROVAL
          ? inFlightSources.find(source => source.owns({ threadId: msg.thread_id, toolCallId: msg.tool_call_id }))
          : undefined;
      if (owner === undefined) {
        rest.push(msg);
        continue;
      }
      const seen = seenByInFlight.get(owner) ?? new Set<string>();
      if (seen.has(msg.tool_call_id)) {
        errors.push(`thread ${msg.thread_id}: duplicate decision for tool_call_id ${msg.tool_call_id}`);
        continue;
      }
      seen.add(msg.tool_call_id);
      seenByInFlight.set(owner, seen);
      inFlightDecisionIds.add(msg.id);
    }

    // The remaining decisions belong to durable sources; each validates them against its own state.
    // (With one durable source today, this is just the thread source; a second would need ownership
    // partitioning so it does not flag another source's calls as unknown.)
    for (const source of this.sources) {
      if (source.settlesInFlight()) {
        continue;
      }
      errors.push(...source.validateDecisions({ messages: rest, queued: input.queued }));
    }
    return { errors, inFlightDecisionIds };
  }

  /**
   * Applies one decision from the orchestrator's mailbox by routing it to the source that owns the
   * call. A decision whose call no owner holds is dropped — an in-flight decision replayed from the
   * inbox after a rebuild names a waiter that is long gone, and dropping it keeps the rebuild clean.
   */
  *submitDecision(event: ApprovalDecisionEvent): Generator<ApplyUserEventsOutput, void, unknown> {
    const owner = this.sources.find(source =>
      source.owns({ threadId: event.thread_id, toolCallId: event.tool_call_id }),
    );
    if (owner === undefined) {
      this.logger.warn('Dropping a decision whose tool call is no longer open', {
        thread_id: event.thread_id,
        tool_call_id: event.tool_call_id,
      });
      return;
    }
    yield* owner.applyDecision(event);
  }

  /**
   * Settles a decision an in-flight source owns, inline inside `send`. An in-flight waiter (e.g. a
   * blocked Code Mode exec) keeps its thread parked, so the batch never settles and the mailbox never
   * drains — waiting for the drain would leave the call parked until it timed out. Does nothing when
   * no in-flight source still owns the call (its waiter may have settled on its own meanwhile).
   */
  applyInFlightDecision(event: ApprovalDecisionEvent): void {
    const owner = this.sources.find(
      source => source.settlesInFlight() && source.owns({ threadId: event.thread_id, toolCallId: event.tool_call_id }),
    );
    if (owner === undefined) {
      return;
    }
    // In-flight sources settle in memory and yield nothing; exhaust the generator for its effect.
    for (const _ of owner.applyDecision(event)) {
      // no-op
    }
  }

  /**
   * Applies a remembered allow to any in-flight source the moment `send` accepts it, for the same
   * reason a decision is settled inline. Deferred entirely when nothing is in-flight, so a turn with
   * no live waiter behaves exactly as before: a policy takes effect only when `execute` drains it.
   */
  applyPolicyInSend(policies: UserToolApprovalPolicyEvent['policies']): void {
    if (!this.sources.some(source => source.settlesInFlight())) {
      return;
    }
    for (const source of this.sources) {
      source.applyPolicy(policies, []);
    }
  }

  /**
   * Records each policy on every source, then resolves any already-pending approvals the policy now
   * covers. Last write wins for a given (server, tool).
   *
   * Emits one APPROVAL_POLICY_APPLY per policy event that includes:
   *  - context appends for approvals the policy covers (from durable sources);
   *  - one user.tool_approval per call already waiting on that policy;
   *  - MCP server patches with merged approval policies;
   *  - the policy event itself.
   */
  *grantPolicies(event: UserToolApprovalPolicyEvent): Generator<InternalApprovalPolicyApplyEvent, void, unknown> {
    const policies = event.policies;
    // Consume time once for the whole grant: do not clear pending approvals with a policy that has
    // already expired while queued.
    const asOf = new Date();

    const context_appends: ThreadContextAppend[] = [];
    const toolApprovalEvents: UserToolApprovalEvent[] = [];
    // Each source's prepared appends, so it commits exactly what it contributed to the envelope.
    const coverageBySource = new Map<ApprovalSource, ThreadContextAppend[]>();
    for (const source of this.sources) {
      const coverage = source.prepareCoveredByPolicy(policies, asOf);
      coverageBySource.set(source, coverage.context_appends);
      context_appends.push(...coverage.context_appends);
      toolApprovalEvents.push(...coverage.tool_approval_events);
    }

    const mcp_servers_patches = this.buildMcpPatches(policies);

    yield {
      type: InternalEventType.APPROVAL_POLICY_APPLY,
      event,
      context_appends,
      tool_approval_events: toolApprovalEvents,
      mcp_servers_patches,
    };

    // Commit the policy (and each source's prepared appends) now that the envelope is out.
    for (const source of this.sources) {
      source.applyPolicy(policies, coverageBySource.get(source) ?? []);
    }
    // Apply the MCP server patches to the MCP server init info.
    for (const server of mcp_servers_patches) {
      this.mcpServerInitInfoById.set(server.id, server);
    }
  }

  /** Cards and outcomes buffered across every source since the last pull. */
  drainPending(): ApprovalStreamEvent[] {
    const events: ApprovalStreamEvent[] = [];
    for (const source of this.sources) {
      events.push(...source.drainPending());
    }
    return events;
  }

  /**
   * One wake signal per source, each resolving when that source may have new stream items. Handed
   * back un-raced so the caller can fold in its own signals and wake in a single `Promise.race` —
   * an extra wrapping race would add a microtask, long enough for an inline settle to retire a card
   * before it is drained.
   */
  changeSignals(): Promise<void>[] {
    return this.sources.map(source => source.waitForChange());
  }

  /** Denies everything pending without ending the turn (a new user message interrupts). */
  cancelPending(reason?: string): void {
    for (const source of this.sources) {
      source.cancelPending(reason);
    }
  }

  /** Denies everything still pending; the turn is over. */
  close(): void {
    for (const source of this.sources) {
      source.close();
    }
  }

  /** Approval server names any source can gate. */
  private knownApprovalServers(): Set<string> {
    const names = new Set<string>();
    for (const source of this.sources) {
      for (const name of source.knownApprovalServers()) {
        names.add(name);
      }
    }
    return names;
  }

  /** Patches known MCP server records with the policies' merged approval policies for affected servers. */
  private buildMcpPatches(policies: ToolApprovalPolicyItem[]): MCPServerInitInfo[] {
    const known = this.knownApprovalServers();
    const affectedMcpServers = new Set(policies.map(p => p.server_name));
    // Merged approval policies per gated server, last write wins within the batch.
    const policiesByServer = new Map<string, Record<string, ToolApprovalPolicy>>();
    for (const policy of policies) {
      if (!known.has(policy.server_name)) {
        continue;
      }
      const existing = policiesByServer.get(policy.server_name) ?? {};
      existing[policy.name] = policy.policy;
      policiesByServer.set(policy.server_name, existing);
    }

    const patches: MCPServerInitInfo[] = [];
    for (const record of this.mcpServerInitInfoById.values()) {
      if (!affectedMcpServers.has(record.name)) {
        continue;
      }
      const inbound = policiesByServer.get(record.name);
      const approval_policies =
        inbound === undefined ? record.approval_policies : { ...(record.approval_policies ?? {}), ...inbound };
      patches.push({ ...record, approval_policies });
    }
    return patches;
  }
}
