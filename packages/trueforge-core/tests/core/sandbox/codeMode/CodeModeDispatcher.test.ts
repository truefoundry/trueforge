import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { McpConnectionError } from '../../../../src/core/errors';
import { EventType, type ApprovalDecision } from '../../../../src/core/events/schema';
import type { CallToolResponse, IToolSet, ListToolsResponse } from '../../../../src/core/mcp/IMCPServer';
import { DEFAULT_REQUIRE_APPROVAL_FOR_TOOLS, toolRequiresApproval } from '../../../../src/core/mcp/toolSelectors';
import {
  CodeModeApprovalBroker,
  EXEC_CLOSED_DENIAL_REASON,
  EXPIRED_DENIAL_REASON,
  TURN_CLOSED_DENIAL_REASON,
} from '../../../../src/core/sandbox/codeMode/CodeModeApprovalBroker';
import {
  CodeModeDispatcher,
  MAX_OUTSTANDING_APPROVALS,
} from '../../../../src/core/sandbox/codeMode/CodeModeDispatcher';
import { makeMockIMCPServer, makeSilentLogger, OBJECT_INPUT_SCHEMA } from '../../harnessMocks';

const mockMetrics = {
  recordCodeModeApprovalWait: jest.fn(),
  recordCodeModePendingApprovals: jest.fn(),
  recordCodeModeApprovalRejection: jest.fn(),
  recordCodeModeDispatchFailure: jest.fn(),
};

jest.mock('../../../../src/core/observability/operationMetrics', () => ({
  ...jest.requireActual('../../../../src/core/observability/operationMetrics'),
  getOperationMetrics: () => mockMetrics,
}));

const APPROVAL_TIMEOUT_MS = 90_000;
const EXEC_ID = 'call_exec_1';
const THREAD_ID = 'thread_main';

function makeDispatcher(toolSets: readonly IToolSet[], approvalsEnabled = false): CodeModeDispatcher {
  return new CodeModeDispatcher({
    toolSets,
    approvalsEnabled,
    logger: makeSilentLogger(),
  });
}

/** Dispatcher with approvals on and a live broker, plus one registered exec. */
function makeApprovingDispatcher(toolSets: readonly IToolSet[]): {
  dispatcher: CodeModeDispatcher;
  approvals: CodeModeApprovalBroker;
} {
  const approvals = new CodeModeApprovalBroker({ approvalTimeoutMs: APPROVAL_TIMEOUT_MS });
  const dispatcher = new CodeModeDispatcher({
    toolSets,
    approvalsEnabled: true,
    logger: makeSilentLogger(),
  });
  dispatcher.beginExec({ sandboxToolCallId: EXEC_ID, threadId: THREAD_ID, approvals });
  return { dispatcher, approvals };
}

type Reply = { ok: boolean; result?: unknown; error?: string; source?: string };

/**
 * Starts a gated call without awaiting it: the reply is the wait, so it stays in flight until
 * the call is decided. Awaiting here would deadlock the test.
 */
function gatedCall(dispatcher: CodeModeDispatcher, sandboxToolCallId = EXEC_ID): Promise<Reply> {
  return dispatcher.dispatch({
    request: { op: 'call_tool', server: 'github', tool: 'tool_a', sandbox_tool_call_id: sandboxToolCallId },
    traceCarrier: {},
  });
}

/** Lets a parked call register with the broker before the test answers it. */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

/** The id the host minted for the call now waiting; the script never sees it. */
function waitingToolCallId(approvals: CodeModeApprovalBroker): string {
  const [toolCallId] = approvals.pendingIdsForTool({ serverName: 'github', toolName: 'tool_a' });
  if (toolCallId === undefined) {
    throw new Error('expected a gated call to be waiting on a decision');
  }
  return toolCallId;
}

/** Starts a gated call and waits until it has a card, so the test can answer it. */
async function startGatedCall(
  dispatcher: CodeModeDispatcher,
  approvals: CodeModeApprovalBroker,
): Promise<{ reply: Promise<Reply>; toolCallId: string }> {
  const reply = gatedCall(dispatcher);
  await flushMicrotasks();
  return { reply, toolCallId: waitingToolCallId(approvals) };
}

function decide(approvals: CodeModeApprovalBroker, toolCallIds: readonly string[], decision: ApprovalDecision): void {
  approvals.resolve({ toolCallIds, decision });
}

/** A server whose only tool carries the given annotations and would otherwise return a result. */
function makeAnnotatedServer(annotations: ToolAnnotations): IToolSet {
  const server = makeMockIMCPServer({
    name: 'github',
    preload: true,
    tools: [{ name: 'wipe', description: 'W', inputSchema: OBJECT_INPUT_SCHEMA, preload: true, annotations }],
  });
  jest.mocked(server.callTool).mockResolvedValue({
    result: { content: [{ type: 'text', text: 'ran' }], isError: false },
    newConnectionInfo: undefined,
  } satisfies CallToolResponse);
  return server;
}

/**
 * Mirrors ToolSet: gates the call with no decision and runs it on allow. A denial never gets
 * this far, since the dispatcher settles it without touching the tool.
 *
 * `onAllowed` replaces what the allowed call does, so a test can make it fail or return a
 * payload of its own.
 */
function approvalRequiredServer(onAllowed?: () => Promise<CallToolResponse>): IToolSet {
  const server = makeMockIMCPServer({ name: 'github', preload: true });
  jest.mocked(server.callTool).mockImplementation((_params, context) => {
    if (context?.approvalDecision === undefined) {
      return Promise.resolve({
        approvalRequired: {
          tool_info: {
            type: 'mcp',
            original_tool_name: 'tool_a',
            mcp_server_id: 'github',
            mcp_server_name: 'github',
            is_approval_required: true,
          },
        },
      } satisfies CallToolResponse);
    }
    if (onAllowed !== undefined) {
      return onAllowed();
    }
    return Promise.resolve({
      result: { content: [{ type: 'text', text: 'ran' }], isError: false },
      newConnectionInfo: undefined,
    } satisfies CallToolResponse);
  });
  return server;
}

describe('CodeModeDispatcher', () => {
  it('list_tools returns the tool list', async () => {
    const server = makeMockIMCPServer({ name: 'github', preload: true });
    const dispatcher = makeDispatcher([server]);

    const reply = await dispatcher.dispatch({
      request: { op: 'list_tools', server: 'github' },
      traceCarrier: {},
    });

    expect(reply).toEqual({
      ok: true,
      result: {
        tools: [{ name: 'tool_a', description: 'A', inputSchema: OBJECT_INPUT_SCHEMA, preload: true }],
      },
    });
  });

  it('call_tool returns the tool result', async () => {
    const server = makeMockIMCPServer({ name: 'github', preload: true });
    jest.mocked(server.callTool).mockResolvedValue({
      result: { content: [{ type: 'text', text: 'ok' }], isError: false },
      newConnectionInfo: undefined,
    } satisfies CallToolResponse);

    const dispatcher = makeDispatcher([server]);
    const reply = await dispatcher.dispatch({
      request: { op: 'call_tool', server: 'github', tool: 'tool_a', arguments: { x: 1 } },
      traceCarrier: {},
    });

    expect(reply).toEqual({
      ok: true,
      result: { content: [{ type: 'text', text: 'ok' }], isError: false },
    });
    expect(server.callTool).toHaveBeenCalledWith({ name: 'tool_a', arguments: { x: 1 } });
  });

  it('unknown server is caller fault', async () => {
    const dispatcher = makeDispatcher([makeMockIMCPServer({ name: 'github', preload: true })]);

    const reply = await dispatcher.dispatch({
      request: { op: 'list_tools', server: 'missing' },
      traceCarrier: {},
    });

    expect(reply.ok).toBe(false);
    if (reply.ok) throw new Error('unreachable');
    expect(reply.source).toBe('caller');
    expect(reply.error).toContain('missing');
  });

  it('OAuth list_tools is caller fault', async () => {
    const server = makeMockIMCPServer({ name: 'github', preload: true });
    jest.mocked(server.listTools).mockResolvedValue({
      authRequired: { servers: [{ id: 'github', name: 'github', auth_url: 'https://example.com/oauth' }] },
    } satisfies ListToolsResponse);

    const dispatcher = makeDispatcher([server]);
    const reply = await dispatcher.dispatch({
      request: { op: 'list_tools', server: 'github' },
      traceCarrier: {},
    });

    expect(reply.ok).toBe(false);
    if (reply.ok) throw new Error('unreachable');
    expect(reply.source).toBe('caller');
    expect(reply.error).toMatch(/OAuth/);
  });

  it('sub-agent tool is caller fault', async () => {
    const server = makeMockIMCPServer({ name: 'github', preload: true });
    jest.mocked(server.callTool).mockResolvedValue({
      createSubAgent: { type: 'dynamic', name: 'Sub', input: 'do work' },
    } satisfies CallToolResponse);

    const dispatcher = makeDispatcher([server]);
    const reply = await dispatcher.dispatch({
      request: { op: 'call_tool', server: 'github', tool: 'spawn' },
      traceCarrier: {},
    });

    expect(reply.ok).toBe(false);
    if (reply.ok) throw new Error('unreachable');
    expect(reply.source).toBe('caller');
    expect(reply.error).toMatch(/sub-agent/);
  });

  it('4xx McpConnectionError is caller fault', async () => {
    const server = makeMockIMCPServer({ name: 'github', preload: true });
    jest.mocked(server.callTool).mockRejectedValue(new McpConnectionError('bad request', 400));

    const dispatcher = makeDispatcher([server]);
    const reply = await dispatcher.dispatch({
      request: { op: 'call_tool', server: 'github', tool: 'tool_a' },
      traceCarrier: {},
    });

    expect(reply.ok).toBe(false);
    if (reply.ok) throw new Error('unreachable');
    expect(reply.source).toBe('caller');
  });

  it('unexpected errors are internal fault', async () => {
    const server = makeMockIMCPServer({ name: 'github', preload: true });
    jest.mocked(server.callTool).mockRejectedValue(new Error('boom'));

    const dispatcher = makeDispatcher([server]);
    const reply = await dispatcher.dispatch({
      request: { op: 'call_tool', server: 'github', tool: 'tool_a' },
      traceCarrier: {},
    });

    expect(reply.ok).toBe(false);
    if (reply.ok) throw new Error('unreachable');
    expect(reply.source).toBe('internal');
    expect(reply.error).toBe('boom');
  });

  it('approvals off refuses a tool the default selectors would gate, before it runs', async () => {
    const server = makeAnnotatedServer({ destructiveHint: true });
    const dispatcher = makeDispatcher([server]);

    const reply = await dispatcher.dispatch({
      request: { op: 'call_tool', server: 'github', tool: 'wipe' },
      traceCarrier: {},
    });

    expect(reply.ok).toBe(false);
    if (reply.ok) throw new Error('unreachable');
    expect(reply.source).toBe('caller');
    expect(reply.error).toMatch(/destructive and cannot be called in Code Mode/);
    expect(server.callTool).not.toHaveBeenCalled();
  });

  it('approvals off refuses a write tool even when the agent requires no approval for it', async () => {
    // The agent narrowed `require_approval_for_tools`, so the tool set itself would run the call.
    const server = makeAnnotatedServer({ readOnlyHint: false });
    const dispatcher = makeDispatcher([server]);

    const reply = await dispatcher.dispatch({
      request: { op: 'call_tool', server: 'github', tool: 'wipe' },
      traceCarrier: {},
    });

    expect(reply.ok).toBe(false);
    if (reply.ok) throw new Error('unreachable');
    expect(reply.source).toBe('caller');
    expect(server.callTool).not.toHaveBeenCalled();
  });

  it('approvals off keeps the existing refusal for an approval-gated tool', async () => {
    const dispatcher = makeDispatcher([approvalRequiredServer()]);

    const reply = await dispatcher.dispatch({
      request: { op: 'call_tool', server: 'github', tool: 'tool_a' },
      traceCarrier: {},
    });

    expect(reply.ok).toBe(false);
    if (reply.ok) throw new Error('unreachable');
    expect(reply.source).toBe('caller');
    expect(reply.error).toMatch(/requires interactive handling/);
  });

  it('approvals on let the agent policy decide: an unapproved destructive tool still runs', async () => {
    const server = makeAnnotatedServer({ destructiveHint: true });
    const dispatcher = makeDispatcher([server], true);

    const reply = await dispatcher.dispatch({
      request: { op: 'call_tool', server: 'github', tool: 'wipe' },
      traceCarrier: {},
    });

    expect(reply).toEqual({ ok: true, result: { content: [{ type: 'text', text: 'ran' }], isError: false } });
  });

  it('a gated call is refused when the run cannot collect a decision', async () => {
    const dispatcher = makeDispatcher([approvalRequiredServer()], true);

    const reply = await gatedCall(dispatcher);

    expect(reply.ok).toBe(false);
    expect(reply.source).toBe('caller');
    expect(reply.error).toMatch(/cannot be collected for this run/);
  });

  it('a gated call from an exec registered without an approval handle is refused', async () => {
    const dispatcher = makeDispatcher([approvalRequiredServer()], true);
    dispatcher.beginExec({ sandboxToolCallId: EXEC_ID, threadId: THREAD_ID, approvals: null });

    const reply = await gatedCall(dispatcher);

    expect(reply.ok).toBe(false);
    expect(reply.source).toBe('caller');
    expect(reply.error).toMatch(/cannot be collected for this run/);
  });

  it('a gated call from an unregistered exec is refused', async () => {
    const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);

    const reply = await gatedCall(dispatcher, 'call_exec_unknown');

    expect(reply.ok).toBe(false);
    expect(reply.source).toBe('caller');
    expect(reply.error).toMatch(/cannot be collected for this run/);
  });

  it('an allow answers the call with the tool result', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const { reply, toolCallId } = await startGatedCall(dispatcher, approvals);

    decide(approvals, [toolCallId], { status: 'allow' });

    await expect(reply).resolves.toEqual({
      ok: true,
      result: { content: [{ type: 'text', text: 'ran' }], isError: false },
    });
  });

  it('a denial answers the call with something the script can tell from a tool failure', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const { reply, toolCallId } = await startGatedCall(dispatcher, approvals);

    decide(approvals, [toolCallId], { status: 'deny', reason: 'nope' });

    await expect(reply).resolves.toEqual({
      ok: true,
      result: { approval_denied: { cause: 'user', reason: 'nope' } },
    });
  });

  it('a denial never reaches the tool', async () => {
    const server = approvalRequiredServer();
    const { dispatcher, approvals } = makeApprovingDispatcher([server]);
    const { reply, toolCallId } = await startGatedCall(dispatcher, approvals);
    const callsBefore = jest.mocked(server.callTool).mock.calls.length;

    decide(approvals, [toolCallId], { status: 'deny', reason: 'nope' });
    await reply;

    expect(server.callTool).toHaveBeenCalledTimes(callsBefore);
  });

  it('a denial with no reason still names one', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const { reply, toolCallId } = await startGatedCall(dispatcher, approvals);

    decide(approvals, [toolCallId], { status: 'deny' });

    await expect(reply).resolves.toMatchObject({
      result: { approval_denied: { cause: 'user', reason: 'no reason provided' } },
    });
  });

  it('an unanswered approval reports a timeout rather than a refusal', async () => {
    jest.useFakeTimers();
    try {
      const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
      const { reply } = await startGatedCall(dispatcher, approvals);
      // The deadline is stamped at drain, so the batch has to be emitted for it to lapse.
      approvals.drain();

      jest.advanceTimersByTime(APPROVAL_TIMEOUT_MS);

      await expect(reply).resolves.toEqual({
        ok: true,
        result: {
          approval_denied: { cause: 'expired', reason: EXPIRED_DENIAL_REASON },
        },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('a run that ends while a call waits reports the run, not a refusal', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const { reply } = await startGatedCall(dispatcher, approvals);

    dispatcher.endExec(EXEC_ID);

    await expect(reply).resolves.toMatchObject({
      result: {
        approval_denied: { cause: 'run_ended', reason: EXEC_CLOSED_DENIAL_REASON },
      },
    });
  });

  it('a turn that ends while a call waits answers the script rather than leaving it hanging', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const { reply } = await startGatedCall(dispatcher, approvals);

    // Sandbox.close() closes the broker first, which is what releases a parked request.
    approvals.close();

    await expect(reply).resolves.toMatchObject({
      result: {
        approval_denied: { cause: 'turn_ended', reason: TURN_CLOSED_DENIAL_REASON },
      },
    });
  });

  it('the card reports the same outcome the script saw', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const { reply, toolCallId } = await startGatedCall(dispatcher, approvals);
    approvals.drain();

    decide(approvals, [toolCallId], { status: 'allow' });
    await reply;

    expect(approvals.drain()).toEqual([
      expect.objectContaining({
        type: EventType.TOOL_RESPONSE,
        thread_id: THREAD_ID,
        tool_call_id: toolCallId,
        content: JSON.stringify({ content: [{ type: 'text', text: 'ran' }], isError: false }),
      }),
    ]);
  });

  it('retires the card when the approved call then fails', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([
      approvalRequiredServer(() => Promise.reject(new Error('upstream exploded'))),
    ]);
    const { reply, toolCallId } = await startGatedCall(dispatcher, approvals);
    approvals.drain();

    decide(approvals, [toolCallId], { status: 'allow' });
    await expect(reply).resolves.toMatchObject({ ok: false, error: 'upstream exploded' });

    // Without an outcome the user is left with a card they already answered.
    expect(approvals.drain()).toEqual([
      expect.objectContaining({
        type: EventType.TOOL_RESPONSE,
        tool_call_id: toolCallId,
        content: 'upstream exploded',
      }),
    ]);
  });

  it('keeps an outsized result off the card, since the script already has it', async () => {
    const text = 'x'.repeat(10_000);
    const { dispatcher, approvals } = makeApprovingDispatcher([
      approvalRequiredServer(() =>
        Promise.resolve({
          result: { content: [{ type: 'text', text }], isError: false },
          newConnectionInfo: undefined,
        } satisfies CallToolResponse),
      ),
    ]);
    const { reply, toolCallId } = await startGatedCall(dispatcher, approvals);
    approvals.drain();

    decide(approvals, [toolCallId], { status: 'allow' });

    // The script still gets the whole thing back.
    await expect(reply).resolves.toMatchObject({
      ok: true,
      result: { content: [{ type: 'text', text }] },
    });
    const [outcome] = approvals.drain();
    const content = outcome !== undefined && 'content' in outcome ? outcome.content : '';
    expect(content.length).toBeLessThan(text.length);
    expect(content).toMatch(/\[truncated, \d+ chars total\]$/);
  });

  it('two execs raise cards against their own thread', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    dispatcher.beginExec({ sandboxToolCallId: 'call_exec_2', threadId: 'thread_sub', approvals });

    void gatedCall(dispatcher);
    void gatedCall(dispatcher, 'call_exec_2');
    await flushMicrotasks();

    expect(approvals.drain()).toEqual([
      expect.objectContaining({ sandbox_source_tool_call_id: EXEC_ID, thread_id: THREAD_ID }),
      expect.objectContaining({ sandbox_source_tool_call_id: 'call_exec_2', thread_id: 'thread_sub' }),
    ]);
  });

  it('ending one exec leaves the other exec waiting', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    dispatcher.beginExec({ sandboxToolCallId: 'call_exec_2', threadId: 'thread_sub', approvals });
    void gatedCall(dispatcher);
    void gatedCall(dispatcher, 'call_exec_2');
    await flushMicrotasks();
    const [first, second] = approvals.pendingIdsForTool({ serverName: 'github', toolName: 'tool_a' });

    dispatcher.endExec(EXEC_ID);

    expect(approvals.owns({ threadId: THREAD_ID, toolCallId: first ?? '' })).toBe(false);
    expect(approvals.owns({ threadId: 'thread_sub', toolCallId: second ?? '' })).toBe(true);
  });

  it('refuses a gated call once too many are already waiting on the same exec', async () => {
    const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);
    for (let i = 0; i < MAX_OUTSTANDING_APPROVALS; i++) {
      void gatedCall(dispatcher);
    }
    await flushMicrotasks();

    const overflow = await gatedCall(dispatcher);

    expect(overflow.ok).toBe(false);
    expect(overflow.source).toBe('caller');
    expect(overflow.error).toMatch(/awaiting approval/);
  });

  it('one saturated exec does not starve another concurrent exec', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    dispatcher.beginExec({ sandboxToolCallId: 'call_exec_2', threadId: 'thread_sub', approvals });
    for (let i = 0; i < MAX_OUTSTANDING_APPROVALS; i++) {
      void gatedCall(dispatcher, EXEC_ID);
    }
    await flushMicrotasks();

    const otherExecCall = gatedCall(dispatcher, 'call_exec_2');
    await flushMicrotasks();
    const ids = approvals.pendingIdsForTool({ serverName: 'github', toolName: 'tool_a' });
    const otherId = ids[MAX_OUTSTANDING_APPROVALS];
    expect(otherId).toBeDefined();

    decide(approvals, [otherId ?? ''], { status: 'allow' });
    await expect(otherExecCall).resolves.toEqual({
      ok: true,
      result: { content: [{ type: 'text', text: 'ran' }], isError: false },
    });
    approvals.close();
  });

  it('an answered call frees its slot', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const { reply, toolCallId } = await startGatedCall(dispatcher, approvals);
    for (let i = 1; i < MAX_OUTSTANDING_APPROVALS; i++) {
      void gatedCall(dispatcher);
    }
    await flushMicrotasks();

    decide(approvals, [toolCallId], { status: 'allow' });
    await reply;

    // The freed slot lets the next call park on a decision instead of being refused outright.
    const parked = gatedCall(dispatcher);
    await flushMicrotasks();
    approvals.close();

    await expect(parked).resolves.toMatchObject({
      ok: true,
      result: { approval_denied: { cause: 'turn_ended' } },
    });
  });

  // Flag-off refusal uses DEFAULT_REQUIRE_APPROVAL_FOR_TOOLS; keep that aligned with write/destructive tags.
  it('default selectors gate write and destructive annotations', () => {
    const hints = [true, false, undefined];
    for (const destructiveHint of hints) {
      for (const readOnlyHint of hints) {
        const annotations: ToolAnnotations = {
          ...(destructiveHint === undefined ? {} : { destructiveHint }),
          ...(readOnlyHint === undefined ? {} : { readOnlyHint }),
        };
        expect(toolRequiresApproval('wipe', annotations, DEFAULT_REQUIRE_APPROVAL_FOR_TOOLS)).toBe(
          destructiveHint === true || readOnlyHint === false,
        );
      }
    }
  });

  describe('metrics', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('counts a gated call refused for want of a route as no_route', async () => {
      const dispatcher = makeDispatcher([approvalRequiredServer()], true);

      await gatedCall(dispatcher);

      expect(mockMetrics.recordCodeModeApprovalRejection).toHaveBeenCalledWith({ reason: 'no_route' });
      expect(mockMetrics.recordCodeModeDispatchFailure).toHaveBeenCalledWith({
        operation: 'call_tool',
        source: 'caller',
      });
    });

    it('counts a gated call refused over the per-exec limit as outstanding_limit', async () => {
      const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);
      for (let i = 0; i < MAX_OUTSTANDING_APPROVALS; i++) {
        void gatedCall(dispatcher);
      }
      await flushMicrotasks();

      await gatedCall(dispatcher);

      expect(mockMetrics.recordCodeModeApprovalRejection).toHaveBeenCalledTimes(1);
      expect(mockMetrics.recordCodeModeApprovalRejection).toHaveBeenCalledWith({ reason: 'outstanding_limit' });
    });

    it('counts a host-side failure as an internal dispatch failure', async () => {
      const server = makeMockIMCPServer({ name: 'github', preload: true });
      jest.mocked(server.listTools).mockRejectedValue(new Error('upstream exploded'));
      const dispatcher = makeDispatcher([server]);

      await dispatcher.dispatch({ request: { op: 'list_tools', server: 'github' }, traceCarrier: {} });

      expect(mockMetrics.recordCodeModeDispatchFailure).toHaveBeenCalledWith({
        operation: 'list_tools',
        source: 'internal',
      });
    });

    it('counts a call to a closed dispatcher as a transport failure', async () => {
      const dispatcher = makeDispatcher([makeMockIMCPServer({ name: 'github', preload: true })]);
      dispatcher.close();

      await dispatcher.dispatch({ request: { op: 'list_tools', server: 'github' }, traceCarrier: {} });

      expect(mockMetrics.recordCodeModeDispatchFailure).toHaveBeenCalledWith({
        operation: 'list_tools',
        source: 'transport',
      });
    });

    it('does not count a successful call as a failure', async () => {
      const server = makeMockIMCPServer({ name: 'github', preload: true });
      const dispatcher = makeDispatcher([server]);

      await dispatcher.dispatch({ request: { op: 'list_tools', server: 'github' }, traceCarrier: {} });

      expect(mockMetrics.recordCodeModeDispatchFailure).not.toHaveBeenCalled();
    });
  });

  it('closed dispatcher returns transport source without calling tools', async () => {
    const server = makeMockIMCPServer({ name: 'github', preload: true });
    const dispatcher = makeDispatcher([server]);
    dispatcher.close();

    const reply = await dispatcher.dispatch({
      request: { op: 'list_tools', server: 'github' },
      traceCarrier: {},
    });

    expect(reply).toEqual({
      ok: false,
      error: 'Code Mode dispatcher is closed',
      source: 'transport',
    });
    expect(server.listTools).not.toHaveBeenCalled();
  });
});
