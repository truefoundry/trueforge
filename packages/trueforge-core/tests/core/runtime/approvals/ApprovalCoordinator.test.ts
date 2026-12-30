import { EventType, newEventId, type ToolApprovalPolicyItem } from '../../../../src/core/events/schema';
import type { ApplyUserEventsOutput, ThreadContextAppend } from '../../../../src/core/runtime/AgentThread.types';
import { ApprovalCoordinator } from '../../../../src/core/runtime/approvals/ApprovalCoordinator';
import type {
  ApprovalDecisionEvent,
  ApprovalSource,
  ApprovalStreamEvent,
  PolicyCoverage,
} from '../../../../src/core/runtime/approvals/ApprovalSource';
import { makeSilentLogger } from '../../harnessMocks';

/** A minimal source whose behaviour the test controls, to exercise the generic coordinator. */
class FakeSource implements ApprovalSource {
  readonly appliedPolicies: ToolApprovalPolicyItem[][] = [];
  cancelledWith: string | null | undefined = undefined;
  closed = false;
  readonly settled: ApprovalDecisionEvent[] = [];

  constructor(
    private readonly opts: {
      inFlight: boolean;
      ownedCalls?: Set<string>;
      servers?: string[];
      pending?: ApprovalStreamEvent[];
    },
  ) {}

  owns(ref: { threadId: string; toolCallId: string }): boolean {
    return this.opts.ownedCalls?.has(ref.toolCallId) === true;
  }
  settlesInFlight(): boolean {
    return this.opts.inFlight;
  }
  knownApprovalServers(): Iterable<string> {
    return this.opts.servers ?? [];
  }
  validateDecisions(): string[] {
    return [];
  }
  *applyDecision(event: ApprovalDecisionEvent): Generator<ApplyUserEventsOutput, void, unknown> {
    this.settled.push(event);
  }
  prepareCoveredByPolicy(): PolicyCoverage {
    return { context_appends: [], tool_approval_events: [] };
  }
  applyPolicy(policies: ToolApprovalPolicyItem[], _contextAppends: ThreadContextAppend[]): void {
    this.appliedPolicies.push(policies);
  }
  drainPending(): ApprovalStreamEvent[] {
    return this.opts.pending ?? [];
  }
  waitForChange(): Promise<void> {
    return new Promise<void>(() => {});
  }
  cancelPending(reason?: string): void {
    this.cancelledWith = reason ?? null;
  }
  close(): void {
    this.closed = true;
  }
}

const makeCoordinator = (): ApprovalCoordinator =>
  new ApprovalCoordinator({ mcpServers: [], logger: makeSilentLogger() });

const approval = (threadId: string, toolCallId: string): ApprovalDecisionEvent => ({
  type: EventType.USER_TOOL_APPROVAL,
  id: newEventId(),
  created_at: new Date().toISOString(),
  thread_id: threadId,
  tool_call_id: toolCallId,
  approval: { status: 'allow' },
});

describe('ApprovalCoordinator', () => {
  it('rejects a policy for a server no source gates', () => {
    const coordinator = makeCoordinator();
    coordinator.register(new FakeSource({ inFlight: false, servers: ['notes'] }));

    expect(coordinator.validateApprovalPolicies([])).toEqual([]);
    expect(
      coordinator.validateApprovalPolicies([
        { server_name: 'notes', name: 'write', policy: { type: 'allow_session' } },
      ]),
    ).toEqual([]);
    expect(
      coordinator.validateApprovalPolicies([
        { server_name: 'other', name: 'write', policy: { type: 'allow_session' } },
      ]),
    ).toEqual([`policies[0]: unknown server_name 'other'`]);
  });

  it('routes a decision to the source that owns the call and drops one nobody owns', () => {
    const coordinator = makeCoordinator();
    const owner = new FakeSource({ inFlight: true, ownedCalls: new Set(['call_1']) });
    coordinator.register(new FakeSource({ inFlight: false }));
    coordinator.register(owner);

    const decision = approval('root', 'call_1');
    expect([...coordinator.submitDecision(decision)]).toEqual([]);
    expect(owner.settled).toEqual([decision]);

    // A call no source owns is dropped silently (no throw, nothing settled).
    expect([...coordinator.submitDecision(approval('root', 'ghost'))]).toEqual([]);
    expect(owner.settled).toHaveLength(1);
  });

  it('flags a duplicate in-flight decision in one batch and returns in-flight ids', () => {
    const coordinator = makeCoordinator();
    coordinator.register(new FakeSource({ inFlight: true, ownedCalls: new Set(['call_1']) }));

    const first = approval('root', 'call_1');
    const dup = approval('root', 'call_1');
    const result = coordinator.validateDecisions({ messages: [first, dup], queued: [] });

    expect(result.errors).toEqual(['thread root: duplicate decision for tool_call_id call_1']);
    expect([...result.inFlightDecisionIds]).toEqual([first.id]);
  });

  it('applies a send-time policy only when an in-flight source is registered', () => {
    const policies: ToolApprovalPolicyItem[] = [
      { server_name: 'notes', name: 'write', policy: { type: 'allow_session' } },
    ];

    const durableOnly = makeCoordinator();
    const durable = new FakeSource({ inFlight: false });
    durableOnly.register(durable);
    durableOnly.applyPolicyInSend(policies);
    expect(durable.appliedPolicies).toEqual([]);

    const withInFlight = makeCoordinator();
    const live = new FakeSource({ inFlight: true });
    const alsoDurable = new FakeSource({ inFlight: false });
    withInFlight.register(live);
    withInFlight.register(alsoDurable);
    withInFlight.applyPolicyInSend(policies);
    expect(live.appliedPolicies).toEqual([policies]);
    expect(alsoDurable.appliedPolicies).toEqual([policies]);
  });

  it('fans drain, cancel, and close out across every source', () => {
    const coordinator = makeCoordinator();
    const card = { type: EventType.TOOL_APPROVAL_REQUIRED } as unknown as ApprovalStreamEvent;
    const a = new FakeSource({ inFlight: true, pending: [card] });
    const b = new FakeSource({ inFlight: false });
    coordinator.register(a);
    coordinator.register(b);

    expect(coordinator.drainPending()).toEqual([card]);
    coordinator.cancelPending('barge-in');
    expect(a.cancelledWith).toBe('barge-in');
    expect(b.cancelledWith).toBe('barge-in');
    coordinator.close();
    expect(a.closed).toBe(true);
    expect(b.closed).toBe(true);
  });
});
