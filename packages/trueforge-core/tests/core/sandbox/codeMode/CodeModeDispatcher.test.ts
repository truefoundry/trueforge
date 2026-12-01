import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { McpConnectionError } from '../../../../src/core/errors';
import { EventType, type ApprovalDecision } from '../../../../src/core/events/schema';
import type { CallToolResponse, IToolSet, ListToolsResponse } from '../../../../src/core/mcp/IMCPServer';
import { DEFAULT_REQUIRE_APPROVAL_FOR_TOOLS, toolRequiresApproval } from '../../../../src/core/mcp/toolSelectors';
import {
  CodeModeApprovalBroker,
  EXEC_CLOSED_DENIAL_REASON,
  EXPIRED_DENIAL_REASON,
} from '../../../../src/core/sandbox/codeMode/CodeModeApprovalBroker';
import {
  CodeModeDispatcher,
  MAX_OUTSTANDING_APPROVALS,
} from '../../../../src/core/sandbox/codeMode/CodeModeDispatcher';
import { makeMockIMCPServer, makeSilentLogger, OBJECT_INPUT_SCHEMA } from '../../harnessMocks';

const APPROVAL_TIMEOUT_MS = 90_000;
// Long enough for the ticket itself to lapse, not just its approval window.
const PAST_TICKET_GRACE_MS = APPROVAL_TIMEOUT_MS + 60_000;
const EXEC_ID = 'call_exec_1';
const THREAD_ID = 'thread_main';

function makeDispatcher(toolSets: readonly IToolSet[], approvalsEnabled = false): CodeModeDispatcher {
  return new CodeModeDispatcher({
    toolSets,
    approvalsEnabled,
    approvalTimeoutMs: APPROVAL_TIMEOUT_MS,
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
    approvalTimeoutMs: APPROVAL_TIMEOUT_MS,
    approvals,
    logger: makeSilentLogger(),
  });
  dispatcher.beginExec({ sourceToolCallId: EXEC_ID, threadId: THREAD_ID });
  return { dispatcher, approvals };
}

function gatedCall(
  dispatcher: CodeModeDispatcher,
  sourceToolCallId = EXEC_ID,
): Promise<{ ok: boolean; result?: unknown; error?: string; source?: string }> {
  return dispatcher.dispatch({
    request: { op: 'call_tool', server: 'github', tool: 'tool_a', source_tool_call_id: sourceToolCallId },
    traceCarrier: {},
  });
}

function poll(
  dispatcher: CodeModeDispatcher,
  toolCallId: string,
): Promise<{ ok: boolean; result?: unknown; error?: string; source?: string }> {
  return dispatcher.dispatch({ request: { op: 'await_approval', tool_call_id: toolCallId }, traceCarrier: {} });
}

/** Lets the dispatcher's settle chain run to completion. */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

/**
 * Answers a card and lets the dispatcher's settle chain run. A real script sees this as its next
 * poll returning a result instead of the ticket.
 */
async function decide(
  approvals: CodeModeApprovalBroker,
  toolCallIds: readonly string[],
  decision: ApprovalDecision,
): Promise<void> {
  approvals.resolve({ toolCallIds, decision });
  await flushMicrotasks();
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
    wasInitialized: undefined,
  } satisfies CallToolResponse);
  return server;
}

/**
 * Mirrors ToolSet: gates the call with no decision and runs it on allow. A denial never gets
 * this far, since the dispatcher settles it without touching the tool.
 */
function approvalRequiredServer(): IToolSet {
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
    return Promise.resolve({
      result: { content: [{ type: 'text', text: 'ran' }], isError: false },
      wasInitialized: undefined,
    } satisfies CallToolResponse);
  });
  return server;
}

function expectApprovalToolCallId(reply: { ok: boolean; result?: unknown }): string {
  expect(reply.ok).toBe(true);
  const result: unknown = reply.result;
  if (
    result === null ||
    typeof result !== 'object' ||
    !('approval_pending' in result) ||
    typeof result.approval_pending !== 'object' ||
    result.approval_pending === null ||
    !('tool_call_id' in result.approval_pending) ||
    typeof result.approval_pending.tool_call_id !== 'string'
  ) {
    throw new Error(`expected an approval ticket, got ${JSON.stringify(result)}`);
  }
  return result.approval_pending.tool_call_id;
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
      wasInitialized: undefined,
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

  it('a gated call from an unregistered exec is refused', async () => {
    const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);

    const reply = await gatedCall(dispatcher, 'call_exec_unknown');

    expect(reply.ok).toBe(false);
    expect(reply.source).toBe('caller');
    expect(reply.error).toMatch(/cannot be collected for this run/);
  });

  it('an approved ticket polls back the tool result', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));

    await decide(approvals, [toolCallId], { status: 'allow' });

    await expect(poll(dispatcher, toolCallId)).resolves.toEqual({
      ok: true,
      result: { content: [{ type: 'text', text: 'ran' }], isError: false },
    });
  });

  it('a denial polls back a denial the script can tell from a tool failure', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));

    await decide(approvals, [toolCallId], { status: 'deny', reason: 'nope' });

    const reply = await poll(dispatcher, toolCallId);
    expect(reply.ok).toBe(true);
    expect(reply.result).toEqual({
      approval_denied: { tool_call_id: toolCallId, cause: 'user', reason: 'nope' },
    });
  });

  it('a denial never reaches the tool', async () => {
    const server = approvalRequiredServer();
    const { dispatcher, approvals } = makeApprovingDispatcher([server]);
    const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));
    const callsBefore = jest.mocked(server.callTool).mock.calls.length;

    await decide(approvals, [toolCallId], { status: 'deny', reason: 'nope' });
    await poll(dispatcher, toolCallId);

    expect(server.callTool).toHaveBeenCalledTimes(callsBefore);
  });

  it('a denial with no reason still names one', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));

    await decide(approvals, [toolCallId], { status: 'deny' });

    const reply = await poll(dispatcher, toolCallId);
    expect(reply.result).toEqual({
      approval_denied: { tool_call_id: toolCallId, cause: 'user', reason: 'no reason provided' },
    });
  });

  it('an unanswered approval reports a timeout rather than a refusal', async () => {
    jest.useFakeTimers();
    try {
      const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
      const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));
      // The deadline is stamped at drain, so the batch has to be emitted for it to lapse.
      approvals.drain();

      jest.advanceTimersByTime(APPROVAL_TIMEOUT_MS);
      await flushMicrotasks();

      const reply = await poll(dispatcher, toolCallId);
      expect(reply.ok).toBe(true);
      expect(reply.result).toEqual({
        approval_denied: {
          tool_call_id: toolCallId,
          cause: 'expired',
          reason: EXPIRED_DENIAL_REASON,
        },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('a run that ends while a call waits reports the run, not a refusal', async () => {
    const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);
    const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));

    dispatcher.endExec(EXEC_ID);
    await flushMicrotasks();

    const reply = await poll(dispatcher, toolCallId);
    expect(reply.result).toEqual({
      approval_denied: { tool_call_id: toolCallId, cause: 'run_ended', reason: EXEC_CLOSED_DENIAL_REASON },
    });
  });

  it('the card reports the same outcome the script saw', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));
    approvals.drain();

    await decide(approvals, [toolCallId], { status: 'allow' });
    await poll(dispatcher, toolCallId);

    expect(approvals.drain()).toEqual([
      expect.objectContaining({
        type: EventType.TOOL_RESPONSE,
        thread_id: THREAD_ID,
        tool_call_id: toolCallId,
        content: JSON.stringify({ content: [{ type: 'text', text: 'ran' }], isError: false }),
      }),
    ]);
  });

  it('a pending call reports the ticket again rather than a result', async () => {
    const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);
    const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));

    expect(expectApprovalToolCallId(await poll(dispatcher, toolCallId))).toBe(toolCallId);
  });

  it('two execs raise cards against their own thread', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    dispatcher.beginExec({ sourceToolCallId: 'call_exec_2', threadId: 'thread_sub' });

    await gatedCall(dispatcher);
    await gatedCall(dispatcher, 'call_exec_2');

    expect(approvals.drain()).toEqual([
      expect.objectContaining({ source_tool_call_id: EXEC_ID, thread_id: THREAD_ID }),
      expect.objectContaining({ source_tool_call_id: 'call_exec_2', thread_id: 'thread_sub' }),
    ]);
  });

  it('ending one exec leaves the other exec waiting', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    dispatcher.beginExec({ sourceToolCallId: 'call_exec_2', threadId: 'thread_sub' });
    const first = expectApprovalToolCallId(await gatedCall(dispatcher));
    const second = expectApprovalToolCallId(await gatedCall(dispatcher, 'call_exec_2'));

    dispatcher.endExec(EXEC_ID);

    expect(approvals.owns(first)).toBe(false);
    expect(approvals.owns(second)).toBe(true);
  });

  it('refuses a gated call once too many tickets are left outstanding', async () => {
    const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);
    for (let i = 0; i < MAX_OUTSTANDING_APPROVALS; i++) {
      expectApprovalToolCallId(await gatedCall(dispatcher));
    }

    const overflow = await gatedCall(dispatcher);

    expect(overflow.ok).toBe(false);
    expect(overflow.source).toBe('caller');
    expect(overflow.error).toMatch(/awaiting approval/);
  });

  it('polling a settled ticket frees its slot', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const firstToolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));
    for (let i = 1; i < MAX_OUTSTANDING_APPROVALS; i++) {
      expectApprovalToolCallId(await gatedCall(dispatcher));
    }

    await decide(approvals, [firstToolCallId], { status: 'allow' });
    await poll(dispatcher, firstToolCallId);

    expectApprovalToolCallId(await gatedCall(dispatcher));
  });

  it('polling a settled approval twice is caller fault', async () => {
    const { dispatcher, approvals } = makeApprovingDispatcher([approvalRequiredServer()]);
    const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));
    await decide(approvals, [toolCallId], { status: 'allow' });
    await poll(dispatcher, toolCallId);

    const again = await poll(dispatcher, toolCallId);

    expect(again.ok).toBe(false);
    expect(again.source).toBe('caller');
    expect(again.error).toMatch(/Unknown approval/);
  });

  it('a ticket polled after it lapses entirely is caller fault', async () => {
    jest.useFakeTimers();
    try {
      const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);
      const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));

      jest.advanceTimersByTime(PAST_TICKET_GRACE_MS);
      const reply = await poll(dispatcher, toolCallId);

      expect(reply.ok).toBe(true);
      expect(reply.result).toMatchObject({
        approval_denied: { tool_call_id: toolCallId, cause: 'expired' },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('lapsed tickets stop occupying the outstanding limit', async () => {
    jest.useFakeTimers();
    try {
      const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);
      for (let i = 0; i < MAX_OUTSTANDING_APPROVALS; i++) {
        expectApprovalToolCallId(await gatedCall(dispatcher));
      }

      jest.advanceTimersByTime(PAST_TICKET_GRACE_MS);

      expectApprovalToolCallId(await gatedCall(dispatcher));
    } finally {
      jest.useRealTimers();
    }
  });

  it('closing the dispatcher ends a script still waiting on an approval', async () => {
    const { dispatcher } = makeApprovingDispatcher([approvalRequiredServer()]);
    const toolCallId = expectApprovalToolCallId(await gatedCall(dispatcher));

    dispatcher.close();

    await expect(poll(dispatcher, toolCallId)).resolves.toEqual({
      ok: false,
      error: 'Code Mode dispatcher is closed',
      source: 'transport',
    });
  });

  // The deleted sandbox-side check blocked exactly this predicate. The flag-off shim reuses the
  // default selectors instead of restating it, so a change to tag semantics must not widen Code Mode.
  it('default selectors match the sandbox destructive predicate they replaced', () => {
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
