import { EventType } from '../../../../src/core/events/schema';
import type { EnrichedToolCall } from '../../../../src/core/llm/LLMTypes';
import {
  CodeModeApprovalBroker,
  EXEC_CLOSED_DENIAL_REASON,
  EXPIRED_DENIAL_REASON,
  TURN_CLOSED_DENIAL_REASON,
  type CodeModeApprovalEvent,
} from '../../../../src/core/sandbox/codeMode/CodeModeApprovalBroker';
import type {
  CodeModeApprovalOutcome,
  CodeModeApprovalRequest,
  CodeModeDenialCause,
} from '../../../../src/core/sandbox/codeMode/types';

const mockMetrics = {
  recordCodeModeApprovalWait: jest.fn(),
  recordCodeModePendingApprovals: jest.fn(),
};

jest.mock('../../../../src/core/observability/operationMetrics', () => ({
  ...jest.requireActual('../../../../src/core/observability/operationMetrics'),
  getOperationMetrics: () => mockMetrics,
}));

const ALLOWED: CodeModeApprovalOutcome = { decision: { status: 'allow' }, cause: 'user' };

function denied(reason: string, cause: CodeModeDenialCause = 'user'): CodeModeApprovalOutcome {
  return { decision: { status: 'deny', reason }, cause };
}

const APPROVAL_TIMEOUT_MS = 90_000;
const EXEC = 'call_exec_1';

function toolCall(overrides: { id: string; serverName?: string; toolName?: string }): EnrichedToolCall {
  const toolName = overrides.toolName ?? 'update_pull_request';
  return {
    id: overrides.id,
    type: 'function',
    function: { name: toolName, arguments: '{"pull_number":412}' },
    tool_info: {
      type: 'mcp',
      server_id: 'mcp_github',
      server_name: overrides.serverName ?? 'github',
      name: toolName,
    },
  };
}

function request(overrides: {
  toolCallId: string;
  sandboxSourceToolCallId?: string;
  threadId?: string;
  serverName?: string;
  toolName?: string;
}): CodeModeApprovalRequest {
  return {
    threadId: overrides.threadId ?? 'main',
    toolCallId: overrides.toolCallId,
    sandboxSourceToolCallId: overrides.sandboxSourceToolCallId ?? EXEC,
    toolCall: toolCall({
      id: overrides.toolCallId,
      ...(overrides.serverName !== undefined ? { serverName: overrides.serverName } : {}),
      ...(overrides.toolName !== undefined ? { toolName: overrides.toolName } : {}),
    }),
  };
}

function makeBroker(): CodeModeApprovalBroker {
  return new CodeModeApprovalBroker({ approvalTimeoutMs: APPROVAL_TIMEOUT_MS });
}

function approvalEvents(events: CodeModeApprovalEvent[]) {
  return events.filter(event => event.type === EventType.TOOL_APPROVAL_REQUIRED);
}

function responseEvents(events: CodeModeApprovalEvent[]) {
  return events.filter(event => event.type === EventType.TOOL_RESPONSE);
}

describe('CodeModeApprovalBroker', () => {
  it('settles two calls on the same tool independently', async () => {
    const broker = makeBroker();
    const first = broker.open(request({ toolCallId: 'call_cm_1' }));
    const second = broker.open(request({ toolCallId: 'call_cm_2' }));

    expect(broker.resolve({ toolCallIds: ['call_cm_1'], decision: { status: 'allow' } })).toBe(1);

    await expect(first).resolves.toEqual(ALLOWED);
    expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_1' })).toBe(false);
    expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_2' })).toBe(true);

    broker.resolve({ toolCallIds: ['call_cm_2'], decision: { status: 'deny', reason: 'no' } });
    await expect(second).resolves.toEqual(denied('no'));
  });

  it('scopes ownership and targeted resolution to the originating thread', async () => {
    const broker = makeBroker();
    const parked = broker.open(request({ toolCallId: 'call_cm_1', threadId: 'main' }));

    expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_1' })).toBe(true);
    expect(broker.owns({ threadId: 'sub', toolCallId: 'call_cm_1' })).toBe(false);
    expect(broker.resolve({ threadId: 'sub', toolCallIds: ['call_cm_1'], decision: { status: 'allow' } })).toBe(0);
    expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_1' })).toBe(true);

    expect(broker.resolve({ threadId: 'main', toolCallIds: ['call_cm_1'], decision: { status: 'allow' } })).toBe(1);
    await expect(parked).resolves.toEqual(ALLOWED);
  });

  it('settles every call waiting on the same tool together, so a remembered allow clears them all', async () => {
    const broker = makeBroker();
    const waiting = [
      broker.open(request({ toolCallId: 'call_cm_1' })),
      broker.open(request({ toolCallId: 'call_cm_2' })),
      broker.open(request({ toolCallId: 'call_cm_3', toolName: 'delete_branch' })),
    ];

    expect(
      broker.resolvePendingApprovalForTool({
        serverName: 'github',
        toolName: 'update_pull_request',
        decision: { status: 'allow' },
      }),
    ).toBe(2);
    await expect(Promise.all([waiting[0], waiting[1]])).resolves.toEqual([ALLOWED, ALLOWED]);
    expect(broker.hasPendingApprovalForTool({ serverName: 'github', toolName: 'update_pull_request' })).toBe(false);
    expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_3' })).toBe(true);
    void waiting[2];
  });

  it('does not match a tool of the same name on another server', () => {
    const broker = makeBroker();
    void broker.open(request({ toolCallId: 'call_cm_1', serverName: 'gitlab' }));

    expect(
      broker.resolvePendingApprovalForTool({
        serverName: 'github',
        toolName: 'update_pull_request',
        decision: { status: 'allow' },
      }),
    ).toBe(0);
    expect(broker.hasPendingApprovalForTool({ serverName: 'github', toolName: 'update_pull_request' })).toBe(false);
    expect(broker.hasPendingApprovalForTool({ serverName: 'gitlab', toolName: 'update_pull_request' })).toBe(true);
  });

  it('drains calls from one exec as a single batch sharing one deadline', () => {
    const broker = makeBroker();
    void broker.open(request({ toolCallId: 'call_cm_1' }));
    void broker.open(request({ toolCallId: 'call_cm_2' }));
    void broker.open(request({ toolCallId: 'call_cm_3' }));

    const events = approvalEvents(broker.drain());

    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event?.sandbox_source_tool_call_id).toBe(EXEC);
    expect(event?.tool_calls.map(call => call.id)).toEqual(['call_cm_1', 'call_cm_2', 'call_cm_3']);
    expect(event?.expires_at).toBeDefined();
  });

  it('drains two execs as two events, each naming its own run', () => {
    const broker = makeBroker();
    void broker.open(request({ toolCallId: 'call_cm_1', sandboxSourceToolCallId: 'call_exec_a', threadId: 'main' }));
    void broker.open(request({ toolCallId: 'call_cm_2', sandboxSourceToolCallId: 'call_exec_b', threadId: 'sub' }));

    const events = approvalEvents(broker.drain());

    expect(events).toHaveLength(2);
    expect(events.map(event => event.sandbox_source_tool_call_id)).toEqual(['call_exec_a', 'call_exec_b']);
    expect(events.map(event => event.thread_id)).toEqual(['main', 'sub']);
  });

  it('drains each call once', () => {
    const broker = makeBroker();
    void broker.open(request({ toolCallId: 'call_cm_1' }));

    expect(approvalEvents(broker.drain())).toHaveLength(1);
    expect(broker.drain()).toEqual([]);
  });

  it('emits an outcome after the card it closes', () => {
    const broker = makeBroker();
    void broker.open(request({ toolCallId: 'call_cm_1' }));
    broker.reportOutcome({ toolCallId: 'call_cm_1', threadId: 'main', content: 'done' });

    const events = broker.drain();

    expect(events.map(event => event.type)).toEqual([EventType.TOOL_APPROVAL_REQUIRED, EventType.TOOL_RESPONSE]);
    const [outcome] = responseEvents(events);
    expect(outcome?.tool_call_id).toBe('call_cm_1');
    expect(outcome?.content).toBe('done');
  });

  it('queues a denial outcome in the same tick, so no drain can stop before it', () => {
    const broker = makeBroker();
    void broker.open(request({ toolCallId: 'call_cm_1' }));
    approvalEvents(broker.drain());

    broker.closeExec(EXEC);

    // No await: waiting on the dispatcher's promise continuation is what used to lose this
    // outcome, leaving the card pending for the rest of the session.
    const [outcome] = responseEvents(broker.drain());
    expect(outcome?.tool_call_id).toBe('call_cm_1');
    expect(JSON.parse(outcome?.content ?? '')).toEqual({
      denied: true,
      cause: 'run_ended',
      reason: EXEC_CLOSED_DENIAL_REASON,
    });
  });

  it('drops the card of a call denied before it was ever shown', () => {
    const broker = makeBroker();
    void broker.open(request({ toolCallId: 'call_cm_1' }));

    broker.closeExec(EXEC);

    // Neither a card nor an outcome: the client was never told about this call.
    expect(broker.drain()).toEqual([]);
  });

  it('closes only the approvals belonging to the exec that ended', async () => {
    const broker = makeBroker();
    const closing = broker.open(request({ toolCallId: 'call_cm_1', sandboxSourceToolCallId: 'call_exec_a' }));
    const surviving = broker.open(request({ toolCallId: 'call_cm_2', sandboxSourceToolCallId: 'call_exec_b' }));

    broker.closeExec('call_exec_a');

    await expect(closing).resolves.toEqual(denied(EXEC_CLOSED_DENIAL_REASON, 'run_ended'));
    expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_1' })).toBe(false);
    expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_2' })).toBe(true);
    void surviving;
  });

  it('denies everything still waiting when the turn closes and ignores late outcomes', async () => {
    const broker = makeBroker();
    const first = broker.open(request({ toolCallId: 'call_cm_1' }));
    const second = broker.open(request({ toolCallId: 'call_cm_2' }));

    broker.close();
    broker.close();
    broker.reportOutcome({ toolCallId: 'call_cm_1', threadId: 'main', content: 'late' });

    await expect(Promise.all([first, second])).resolves.toEqual([
      denied(TURN_CLOSED_DENIAL_REASON, 'turn_ended'),
      denied(TURN_CLOSED_DENIAL_REASON, 'turn_ended'),
    ]);
    expect(broker.drain()).toEqual([]);
  });

  it('denies a call opened after the turn closed, rather than blocking the script', async () => {
    const broker = makeBroker();
    broker.close();

    await expect(broker.open(request({ toolCallId: 'call_cm_1' }))).resolves.toEqual(
      denied(TURN_CLOSED_DENIAL_REASON, 'turn_ended'),
    );
  });

  it('wakes a parked waiter when a call is opened', async () => {
    const broker = makeBroker();
    const parked = broker.waitForChange();
    void broker.open(request({ toolCallId: 'call_cm_1' }));

    await expect(parked).resolves.toBeUndefined();
  });

  describe('metrics', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('counts a parked call up while it waits and back down once it is allowed', async () => {
      const broker = makeBroker();
      const pending = broker.open(request({ toolCallId: 'call_cm_1' }));
      expect(mockMetrics.recordCodeModePendingApprovals).toHaveBeenLastCalledWith({ delta: 1 });

      broker.resolve({ toolCallIds: ['call_cm_1'], decision: { status: 'allow' } });
      await pending;

      expect(mockMetrics.recordCodeModePendingApprovals).toHaveBeenLastCalledWith({ delta: -1 });
      expect(mockMetrics.recordCodeModeApprovalWait).toHaveBeenCalledWith({
        outcome: 'allowed',
        durationSeconds: expect.any(Number),
      });
    });

    it('reports a person denying as denied_by_user', async () => {
      const broker = makeBroker();
      const pending = broker.open(request({ toolCallId: 'call_cm_1' }));

      broker.resolve({ toolCallIds: ['call_cm_1'], decision: { status: 'deny', reason: 'no' } });
      await pending;

      expect(mockMetrics.recordCodeModeApprovalWait).toHaveBeenCalledWith({
        outcome: 'denied_by_user',
        durationSeconds: expect.any(Number),
      });
    });

    it('reports a run that ended before the decision as run_ended', async () => {
      const broker = makeBroker();
      const pending = broker.open(request({ toolCallId: 'call_cm_1' }));

      broker.closeExec(EXEC);
      await pending;

      expect(mockMetrics.recordCodeModeApprovalWait).toHaveBeenCalledWith({
        outcome: 'run_ended',
        durationSeconds: expect.any(Number),
      });
      expect(mockMetrics.recordCodeModePendingApprovals).toHaveBeenLastCalledWith({ delta: -1 });
    });

    it('reports a turn that ended before the decision as turn_ended', async () => {
      const broker = makeBroker();
      const pending = broker.open(request({ toolCallId: 'call_cm_1' }));

      broker.close();
      await pending;

      expect(mockMetrics.recordCodeModeApprovalWait).toHaveBeenCalledWith({
        outcome: 'turn_ended',
        durationSeconds: expect.any(Number),
      });
      expect(mockMetrics.recordCodeModePendingApprovals).toHaveBeenLastCalledWith({ delta: -1 });
    });

    describe('expiry', () => {
      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('reports a call whose deadline passed as expired', async () => {
        const broker = makeBroker();
        const pending = broker.open(request({ toolCallId: 'call_cm_1' }));
        broker.drain();

        jest.advanceTimersByTime(APPROVAL_TIMEOUT_MS);
        await pending;

        expect(mockMetrics.recordCodeModeApprovalWait).toHaveBeenCalledWith({
          outcome: 'expired',
          durationSeconds: expect.any(Number),
        });
        expect(mockMetrics.recordCodeModePendingApprovals).toHaveBeenLastCalledWith({ delta: -1 });
      });
    });
  });

  describe('expiry', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('denies a call whose deadline passes, leaving the script to catch it', async () => {
      const broker = makeBroker();
      const pending = broker.open(request({ toolCallId: 'call_cm_1' }));
      broker.drain();

      jest.advanceTimersByTime(APPROVAL_TIMEOUT_MS);

      await expect(pending).resolves.toEqual(denied(EXPIRED_DENIAL_REASON, 'expired'));
      expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_1' })).toBe(false);
    });

    it('does not start the clock until the card has been emitted', async () => {
      const broker = makeBroker();
      const settled = jest.fn();
      void broker.open(request({ toolCallId: 'call_cm_1' })).then(settled);

      jest.advanceTimersByTime(APPROVAL_TIMEOUT_MS * 2);
      await Promise.resolve();

      expect(settled).not.toHaveBeenCalled();
      expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_1' })).toBe(true);
    });

    it('expires a whole batch together, since they share one deadline', async () => {
      const broker = makeBroker();
      const first = broker.open(request({ toolCallId: 'call_cm_1' }));
      broker.drain();
      jest.advanceTimersByTime(APPROVAL_TIMEOUT_MS / 2);
      const second = broker.open(request({ toolCallId: 'call_cm_2' }));
      broker.drain();

      jest.advanceTimersByTime(APPROVAL_TIMEOUT_MS / 2);

      await expect(first).resolves.toEqual(denied(EXPIRED_DENIAL_REASON, 'expired'));
      expect(broker.owns({ threadId: 'main', toolCallId: 'call_cm_2' })).toBe(true);

      jest.advanceTimersByTime(APPROVAL_TIMEOUT_MS / 2);
      await expect(second).resolves.toEqual(denied(EXPIRED_DENIAL_REASON, 'expired'));
    });

    it('leaves an answered call alone when a later deadline fires', async () => {
      const broker = makeBroker();
      const answered = broker.open(request({ toolCallId: 'call_cm_1' }));
      broker.drain();
      broker.resolve({ toolCallIds: ['call_cm_1'], decision: { status: 'allow' } });

      jest.advanceTimersByTime(APPROVAL_TIMEOUT_MS * 2);

      await expect(answered).resolves.toEqual(ALLOWED);
    });
  });
});
