/**
 * End-to-end same-turn resume tests at the agent-session level. Exercises the
 * TurnHandle.send → orchestrator resume seam the POST /events handler drives in production.
 */
import { MAIN_THREAD_ID, type TurnRecord } from '../../src/agent-session/models/TurnRecord';
import { AgentSpecSchema } from '../../src/agent-session/schemas/agentSpec';
import { EventType } from '../../src/agent-session/schemas/events';
import { CancellationReason } from '../../src/agent-session/schemas/turn';
import { Sessions } from '../../src/agent-session/Sessions';
import { InMemorySessionStore } from '../../src/agent-session/store/InMemorySessionStore';
import { TurnOwnershipLostError } from '../../src/agent-session/store/SessionStoreErrors';
import type { TurnStreamingEvent } from '../../src/agent-session/TurnHandle';
import { createInitialTurnMetricsCheckpoint } from '../../src/agent-session/turnMetrics';
import { TurnResourceResolver } from '../../src/agent-session/TurnResourceResolver';
import type { AgentCapability } from '../../src/core/capabilities/AgentCapability';
import { type MCPServerInitInfo, newEventId } from '../../src/core/events/schema';
import type { IToolSet, ListToolsResponse, ToolSource } from '../../src/core/mcp/IMCPServer';
import { toolResultResponse } from '../../src/core/mcp/IMCPServer';
import { computeConnectorFingerprint, RemoteMCP } from '../../src/core/mcp/RemoteMCP';
import { ToolSet } from '../../src/core/mcp/ToolSet';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import { withTimeout } from '../../src/core/util/promiseUtils';
import {
  textReplyStream,
  WRITE_NOTE_CALL_ID,
  WRITE_NOTE_RESULT,
  WRITE_NOTE_TOOL_NAME,
  writeNoteToolCallStream,
} from '../orchestration/helpers/helpers';
import {
  makeAgentSpec,
  makeSilentLogger,
  makeTestResolver,
  mintTestTurnId,
  sendWithInbox,
  TEST_ACTIVE_EXECUTOR_ID,
} from './testHelpers';

/** notes MCP source exposing an approval-gated write_note tool; `callTool` proves allow runs it. */
function makeWriteNoteSource(callTool: ToolSource['callTool']): ToolSource {
  return {
    name: 'notes',
    id: 'notes',
    serverClass: 'local',
    listTools: () =>
      Promise.resolve({
        result: {
          tools: [
            {
              name: WRITE_NOTE_TOOL_NAME,
              description: 'Write a note',
              inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
              preload: true,
            },
          ],
        },
        newConnectionInfo: undefined,
      }),
    callTool,
    toolCallInfo: () =>
      Promise.resolve({
        type: 'mcp',
        mcp_server_id: 'notes',
        mcp_server_name: 'notes',
        original_tool_name: WRITE_NOTE_TOOL_NAME,
      }),
  };
}

function makeApprovalGatedCapability(): { capability: AgentCapability; callTool: jest.Mock } {
  const callTool = jest.fn(() => Promise.resolve(toolResultResponse({ text: WRITE_NOTE_RESULT })));
  const toolSet: IToolSet = new ToolSet({
    source: makeWriteNoteSource(callTool),
    selectors: {
      enableTools: ['@all'],
      disableTools: [],
      preloadTools: [],
      requireApprovalForTools: [WRITE_NOTE_TOOL_NAME],
    },
    preload: true,
    approvalPolicies: undefined,
  });
  return { capability: { systemToolSets: [toolSet] }, callTool };
}

/** A preloaded tool set that needs OAuth until `authorize()` is called. */
function makeAuthCapability() {
  let authorized = false;
  const listTools = jest.fn((): Promise<ListToolsResponse> => {
    if (!authorized) {
      return Promise.resolve({
        authRequired: {
          servers: [{ id: 'oauth-server', name: 'oauth-server', auth_url: 'https://auth.example' }],
        },
      });
    }
    return Promise.resolve({ result: { tools: [] }, newConnectionInfo: undefined });
  });
  const toolSet: IToolSet = {
    id: 'oauth-server',
    name: 'oauth-server',
    serverClass: 'local',
    preload: true,
    hasPreloadedTools: true,
    listTools,
    callTool: jest.fn(),
    toolCallInfo: jest.fn(),
    identifyToolCall: jest.fn(),
    setApprovalPolicy: jest.fn(),
    getApprovalPolicies: jest.fn(() => ({})),
    supportsApprovals: false,
    hasApplicableApprovalPolicy: jest.fn(() => false),
  };
  return {
    capability: { systemToolSets: [toolSet] } satisfies AgentCapability,
    authorize: () => {
      authorized = true;
    },
    listTools,
  };
}

function makeToolExecutionAuthCapability() {
  const listTools = jest.fn(() =>
    Promise.resolve({
      result: {
        tools: [
          {
            name: WRITE_NOTE_TOOL_NAME,
            description: 'Write a note',
            inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
            preload: true,
          },
        ],
      },
      newConnectionInfo: undefined,
    } satisfies ListToolsResponse),
  );
  const callTool = jest.fn(() =>
    Promise.resolve({
      authRequired: {
        servers: [{ id: 'oauth-server', name: 'oauth-server', auth_url: 'https://auth.example' }],
      },
    }),
  );
  const toolSet = new ToolSet({
    source: {
      name: 'oauth-server',
      id: 'oauth-server',
      serverClass: 'local',
      listTools,
      callTool,
      toolCallInfo: () =>
        Promise.resolve({
          type: 'mcp',
          mcp_server_id: 'oauth-server',
          mcp_server_name: 'oauth-server',
          original_tool_name: WRITE_NOTE_TOOL_NAME,
        }),
    },
    selectors: {
      enableTools: ['@all'],
      disableTools: [],
      preloadTools: [],
      requireApprovalForTools: [],
    },
    preload: true,
    approvalPolicies: undefined,
  });
  return { capability: { systemToolSets: [toolSet] } satisfies AgentCapability, listTools, callTool };
}

describe('TurnHandle.send() full-approval resume (agent-session e2e)', () => {
  const ROOT_FINAL = 'note saved';

  async function createSession() {
    const store = new InMemorySessionStore();
    const sessions = new Sessions({ sessionStore: store });
    const session = await sessions.create({
      tenant_id: 'tenant-1',
      session_id: 's1',
      created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
      agent: { type: 'inline', spec: makeAgentSpec() },
      external_id: null,
    });
    return { store, session };
  }

  it('pauses the live stream on tool approval, then send(allow) resumes it to done', async () => {
    const { store, session } = await createSession();
    const { capability, callTool } = makeApprovalGatedCapability();
    // First LLM call emits the gated write_note tool call; the follow-up call (after the tool
    // response) returns the final assistant text.
    const llmCreate = jest
      .fn()
      .mockImplementationOnce(() => writeNoteToolCallStream())
      .mockImplementation(() => textReplyStream(ROOT_FINAL));
    const controller = new AbortController();

    const turn = await session.createTurn({
      turn_id: mintTestTurnId(),
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
      previous_turn_id: 'none',
      abortController: controller,
      resolver: makeTestResolver({ extraCapabilities: [capability], llmCreate }),
    });
    expect(turn.state.status).toBe('running');

    // Drive the live stream exactly as the wiring layer would: when it parks on the approval
    // (turn.update paused), inject the approval decision via TurnHandle.send(), which wakes the
    // SAME execution, then keep draining to terminal done.
    const types: string[] = [];
    const events: { type: string; [k: string]: unknown }[] = [];
    let paused = false;
    let sent = false;
    const iterator = turn.stream();
    let step = await iterator.next();
    while (!step.done) {
      const event = step.value as { type: string; state?: { status: string }; [k: string]: unknown };
      types.push(event.type);
      events.push(event);
      if (event.type === EventType.TURN_UPDATE && event.state?.status === 'paused') {
        paused = true;
        // The gated tool has NOT run while we are parked awaiting the decision.
        expect(callTool).not.toHaveBeenCalled();
        expect(sent).toBe(false);
        await sendWithInbox(turn, store, [
          {
            type: EventType.USER_TOOL_APPROVAL,
            id: newEventId(),
            created_at: new Date().toISOString(),
            thread_id: MAIN_THREAD_ID,
            tool_call_id: WRITE_NOTE_CALL_ID,
            approval: { status: 'allow' },
          },
        ]);
        sent = true;
      }
      step = await iterator.next();
    }

    // The stream paused once and resumed to a terminal done.
    expect(paused).toBe(true);
    expect(sent).toBe(true);
    expect(types[0]).toBe(EventType.TURN_CREATED);
    expect(types[types.length - 1]).toBe(EventType.TURN_DONE);

    // Approval-required was surfaced before the pause; the tool response + final model message
    // came out after the resume; the tool ran exactly once (allow).
    const approvalRequired = events.find(e => e.type === EventType.TOOL_APPROVAL_REQUIRED);
    expect(approvalRequired).toMatchObject({ tool_calls: [{ id: WRITE_NOTE_CALL_ID }] });
    expect(events.some(e => e.type === EventType.TOOL_RESPONSE && e['tool_call_id'] === WRITE_NOTE_CALL_ID)).toBe(true);
    expect(events.some(e => e.type === EventType.MODEL_MESSAGE)).toBe(true);
    // Deltas pass through the stream (never persisted); the final reply text rides the delta.
    expect(events.some(e => e.type === EventType.MODEL_MESSAGE_DELTA && e['content'] === ROOT_FINAL)).toBe(true);
    expect(callTool).toHaveBeenCalledTimes(1);

    // Terminal state is durably committed.
    expect(turn.state.status).toBe('done');
    const stored = await store.getTurn({ session_id: 's1', turn_id: turn.id });
    expect(stored?.state.status).toBe('done');
  });

  it('persists and streams a user.tool_approval for the call a session policy resolves while paused', async () => {
    const { store, session } = await createSession();
    const { capability, callTool } = makeApprovalGatedCapability();
    const llmCreate = jest
      .fn()
      .mockImplementationOnce(() => writeNoteToolCallStream())
      .mockImplementation(() => textReplyStream(ROOT_FINAL));
    const controller = new AbortController();
    const turn = await session.createTurn({
      turn_id: mintTestTurnId(),
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
      previous_turn_id: 'none',
      abortController: controller,
      resolver: makeTestResolver({ extraCapabilities: [capability], llmCreate }),
    });

    const policyEventId = newEventId();
    const events: TurnStreamingEvent[] = [];
    let sent = false;
    for await (const event of turn.stream()) {
      events.push(event);
      if (event.type === EventType.TURN_UPDATE && event.state.status === 'paused' && !sent) {
        await sendWithInbox(turn, store, [
          {
            type: EventType.USER_TOOL_APPROVAL_POLICY,
            id: policyEventId,
            created_at: new Date().toISOString(),
            policies: [{ server_name: 'notes', name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } }],
          },
        ]);
        sent = true;
      }
    }

    expect(sent).toBe(true);
    expect(turn.state.status).toBe('done');
    expect(callTool).toHaveBeenCalledTimes(1);

    const expectedApproval = {
      type: EventType.USER_TOOL_APPROVAL,
      thread_id: MAIN_THREAD_ID,
      tool_call_id: WRITE_NOTE_CALL_ID,
      approval: { status: 'allow' },
    };
    const streamedApprovals = events.filter(e => e.type === EventType.USER_TOOL_APPROVAL);
    expect(streamedApprovals).toEqual([expect.objectContaining(expectedApproval)]);

    const { data: persisted } = await store.listTurnEvents({
      session_id: 's1',
      turn_id: turn.id,
      limit: 100,
      page_token: undefined,
      order: 'asc',
    });
    const persistedApprovals = persisted.filter(e => e.type === EventType.USER_TOOL_APPROVAL);
    expect(persistedApprovals).toEqual([expect.objectContaining(expectedApproval)]);
    expect(persistedApprovals[0]?.id).toBe(streamedApprovals[0]?.id);
    const policyIndex = persisted.findIndex(e => e.id === policyEventId);
    const approvalIndex = persisted.findIndex(e => e.type === EventType.USER_TOOL_APPROVAL);
    expect(policyIndex).toBeGreaterThanOrEqual(0);
    expect(approvalIndex).toBeGreaterThan(policyIndex);
  });

  it('keeps the stream parked after ownership is lost until abort', async () => {
    const { store, session } = await createSession();
    const { capability, callTool } = makeApprovalGatedCapability();
    const controller = new AbortController();
    const turn = await session.createTurn({
      turn_id: mintTestTurnId(),
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
      previous_turn_id: 'none',
      abortController: controller,
      resolver: makeTestResolver({
        extraCapabilities: [capability],
        llmCreate: jest.fn().mockImplementation(() => writeNoteToolCallStream()),
      }),
    });

    const iterator = turn.stream();
    let step = await iterator.next();
    while (!step.done && !(step.value.type === EventType.TURN_UPDATE && step.value.state.status === 'paused')) {
      step = await iterator.next();
    }
    expect(step.done).toBe(false);

    const won = await store.claimTurnExecutor({
      session_id: 's1',
      turn_id: turn.id,
      expected_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      new_executor_id: 'executor-b',
    });
    expect(won).toBe(true);

    const pending = iterator.next();
    pending.catch(() => undefined);
    // Stale executor cannot insert inbox rows. Wake the parked generator so the
    // next fenced persist hits TurnOwnershipLostError and stays suspended.
    for await (const _batch of turn.send([
      {
        type: EventType.USER_TOOL_APPROVAL,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: MAIN_THREAD_ID,
        tool_call_id: WRITE_NOTE_CALL_ID,
        approval: { status: 'allow' },
      },
    ])) {
      // intentionally not inserting
    }

    try {
      const parked = await Promise.race([
        pending.then(
          () => false,
          () => false,
        ),
        new Promise<boolean>(resolve => {
          setTimeout(() => resolve(true), 50);
        }),
      ]);
      expect(parked).toBe(true);
      expect(callTool).not.toHaveBeenCalled();

      controller.abort(CancellationReason.Abandoned);
      await expect(withTimeout(pending, 1_000, 'ownership-loss abort')).rejects.toBeInstanceOf(TurnOwnershipLostError);
    } finally {
      if (!controller.signal.aborted) {
        controller.abort(CancellationReason.Abandoned);
      }
    }

    const stored = await store.getTurn({ session_id: 's1', turn_id: turn.id });
    expect(stored?.active_executor_id).toBe('executor-b');
    expect(stored?.state.status).toBe('paused');
  });

  it('abandon while parked at approval wakes execution and persists client cancellation', async () => {
    const { store, session } = await createSession();
    const { capability } = makeApprovalGatedCapability();
    const controller = new AbortController();
    const turn = await session.createTurn({
      turn_id: mintTestTurnId(),
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
      previous_turn_id: 'none',
      abortController: controller,
      resolver: makeTestResolver({
        extraCapabilities: [capability],
        llmCreate: jest.fn().mockImplementation(() => writeNoteToolCallStream()),
      }),
    });

    const iterator = turn.stream();
    let step = await iterator.next();
    while (!step.done && !(step.value.type === EventType.TURN_UPDATE && step.value.state.status === 'paused')) {
      step = await iterator.next();
    }
    expect(step.done).toBe(false);

    // Park execute() on wakeSignal.wait(), then abandon without aborting the caller's controller.
    const pendingNext = iterator.next();
    const close = iterator.return(undefined);
    try {
      await withTimeout(Promise.all([pendingNext, close]), 1_000, 'paused stream abandonment');
    } finally {
      // Releases the old broken implementation too, so a failed regression test cannot hang Jest.
      if (!controller.signal.aborted) {
        controller.abort(CancellationReason.ClientCancelled);
      }
    }

    expect(turn.state).toMatchObject({
      status: 'cancelled',
      reason: CancellationReason.ClientCancelled,
    });
    const stored = await store.getTurn({ session_id: 's1', turn_id: turn.id });
    expect(stored?.state).toMatchObject({
      status: 'cancelled',
      reason: CancellationReason.ClientCancelled,
    });
  });
});

describe('TurnHandle.send() MCP-auth continuation', () => {
  it('persists the wait, resumes the same turn, and retries preloaded-tool initialization', async () => {
    const store = new InMemorySessionStore();
    const sessions = new Sessions({ sessionStore: store });
    const session = await sessions.create({
      tenant_id: 'tenant-1',
      session_id: 's1',
      created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
      agent: { type: 'inline', spec: makeAgentSpec() },
      external_id: null,
    });
    const { capability, authorize, listTools } = makeAuthCapability();
    const turn = await session.createTurn({
      turn_id: mintTestTurnId(),
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
      previous_turn_id: 'none',
      abortController: new AbortController(),
      resolver: makeTestResolver({
        extraCapabilities: [capability],
        llmCreate: jest.fn(() => textReplyStream('authorized')),
      }),
    });

    const eventTypes: string[] = [];
    const iterator = turn.stream();
    let sentContinue = false;
    const next = () =>
      withTimeout(iterator.next(), 1_000, `next after ${eventTypes.join(',')}; sentContinue=${String(sentContinue)}`);
    let step = await next();
    while (!step.done) {
      eventTypes.push(step.value.type);
      if (step.value.type === EventType.MCP_AUTH_REQUIRED) {
        const stored = await store.getTurn({ session_id: 's1', turn_id: turn.id });
        expect(stored?.snapshot.threads[MAIN_THREAD_ID]?.pending_mcp_auth).toBe(true);
      }
      if (!sentContinue && step.value.type === EventType.TURN_UPDATE && step.value.state.status === 'paused') {
        authorize();
        const sends = await Promise.allSettled([
          sendWithInbox(turn, store, [
            {
              type: EventType.USER_MCP_AUTH_CONTINUE,
              id: newEventId(),
              created_at: new Date().toISOString(),
            },
          ]),
          sendWithInbox(turn, store, [
            {
              type: EventType.USER_MCP_AUTH_CONTINUE,
              id: newEventId(),
              created_at: new Date().toISOString(),
            },
          ]),
        ]);
        expect(sends.every(result => result.status === 'fulfilled')).toBe(true);
        sentContinue = true;
      }
      if (step.value.type === EventType.USER_MCP_AUTH_CONTINUE) {
        const stored = await store.getTurn({ session_id: 's1', turn_id: turn.id });
        expect(stored?.snapshot.threads[MAIN_THREAD_ID]?.pending_mcp_auth).toBe(false);
      }
      step = await next();
    }

    expect(sentContinue).toBe(true);
    expect(listTools).toHaveBeenCalledTimes(2);
    expect(eventTypes).toContain(EventType.MCP_AUTH_REQUIRED);
    expect(eventTypes.filter(type => type === EventType.USER_MCP_AUTH_CONTINUE)).toHaveLength(2);
    expect(eventTypes[eventTypes.length - 1]).toBe(EventType.TURN_DONE);
    expect(turn.state.status).toBe('done');
  });

  it('re-emits auth-required and pauses again when initialization remains unauthorized', async () => {
    const store = new InMemorySessionStore();
    const sessions = new Sessions({ sessionStore: store });
    const session = await sessions.create({
      tenant_id: 'tenant-1',
      session_id: 's1',
      created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
      agent: { type: 'inline', spec: makeAgentSpec() },
      external_id: null,
    });
    const { capability, authorize, listTools } = makeAuthCapability();
    const turn = await session.createTurn({
      turn_id: mintTestTurnId(),
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
      previous_turn_id: 'none',
      abortController: new AbortController(),
      resolver: makeTestResolver({
        extraCapabilities: [capability],
        llmCreate: jest.fn(() => textReplyStream('authorized')),
      }),
    });

    const eventTypes: string[] = [];
    let pauseCount = 0;
    const iterator = turn.stream();
    let step = await withTimeout(iterator.next(), 1_000, 'initial auth event');
    while (!step.done) {
      eventTypes.push(step.value.type);
      if (step.value.type === EventType.TURN_UPDATE && step.value.state.status === 'paused') {
        pauseCount++;
        if (pauseCount === 2) {
          authorize();
        }
        await sendWithInbox(turn, store, [
          {
            type: EventType.USER_MCP_AUTH_CONTINUE,
            id: newEventId(),
            created_at: new Date().toISOString(),
          },
        ]);
      }
      step = await withTimeout(iterator.next(), 1_000, `auth retry after pause ${String(pauseCount)}`);
    }

    expect(pauseCount).toBe(2);
    expect(eventTypes.filter(type => type === EventType.MCP_AUTH_REQUIRED)).toHaveLength(2);
    expect(eventTypes.filter(type => type === EventType.USER_MCP_AUTH_CONTINUE)).toHaveLength(2);
    expect(listTools).toHaveBeenCalledTimes(3);
    expect(turn.state.status).toBe('done');
  });

  it('keeps waiting for continue when another executor rebuilds the paused turn', async () => {
    const store = new InMemorySessionStore();
    const sessions = new Sessions({ sessionStore: store });
    const session = await sessions.create({
      tenant_id: 'tenant-1',
      session_id: 's1',
      created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
      agent: { type: 'inline', spec: makeAgentSpec() },
      external_id: null,
    });
    const { capability, authorize, listTools } = makeAuthCapability();
    const resolverFor = () =>
      makeTestResolver({
        extraCapabilities: [capability],
        llmCreate: jest.fn(() => textReplyStream('authorized')),
      });
    const original = new AbortController();
    const turn = await session.createTurn({
      turn_id: mintTestTurnId(),
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
      previous_turn_id: 'none',
      abortController: original,
      resolver: resolverFor(),
    });

    const originalIterator = turn.stream();
    let step = await withTimeout(originalIterator.next(), 1_000, 'initial auth event');
    while (!step.done && !(step.value.type === EventType.TURN_UPDATE && step.value.state.status === 'paused')) {
      step = await withTimeout(originalIterator.next(), 1_000, 'auth pause');
    }
    expect(step.done).toBe(false);
    const listToolsCallsAtPause = listTools.mock.calls.length;

    const won = await store.claimTurnExecutor({
      session_id: 's1',
      turn_id: turn.id,
      expected_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      new_executor_id: 'executor-b',
    });
    expect(won).toBe(true);
    const parkedOriginal = originalIterator.next();
    parkedOriginal.catch(() => undefined);
    original.abort(CancellationReason.Abandoned);

    const rebuilt = await session.rebuildTurn({
      turn_id: turn.id,
      active_executor_id: 'executor-b',
      resolver: resolverFor(),
      abortController: new AbortController(),
    });
    // A rebuilt paused turn parks until a send arrives; it must not retry initialization on its own.
    const iterator = rebuilt.stream();
    const firstEvent = iterator.next();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(listTools).toHaveBeenCalledTimes(listToolsCallsAtPause);

    authorize();
    await sendWithInbox(rebuilt, store, [
      { type: EventType.USER_MCP_AUTH_CONTINUE, id: newEventId(), created_at: new Date().toISOString() },
    ]);

    const eventTypes: string[] = [];
    let next = await withTimeout(firstEvent, 1_000, 'rebuilt stream start');
    while (!next.done) {
      eventTypes.push(next.value.type);
      next = await withTimeout(iterator.next(), 1_000, 'rebuilt stream');
    }

    expect(eventTypes.filter(type => type === EventType.MCP_AUTH_REQUIRED)).toHaveLength(0);
    expect(eventTypes.filter(type => type === EventType.USER_MCP_AUTH_CONTINUE)).toHaveLength(1);
    expect(rebuilt.state.status).toBe('done');
  });

  it('continues after tool-execution auth without reinitializing tools', async () => {
    const store = new InMemorySessionStore();
    const sessions = new Sessions({ sessionStore: store });
    const session = await sessions.create({
      tenant_id: 'tenant-1',
      session_id: 's1',
      created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
      agent: { type: 'inline', spec: makeAgentSpec() },
      external_id: null,
    });
    const { capability, listTools, callTool } = makeToolExecutionAuthCapability();
    const llmCreate = jest
      .fn()
      .mockImplementationOnce(() => writeNoteToolCallStream())
      .mockImplementation(() => textReplyStream('continued after auth'));
    const turn = await session.createTurn({
      turn_id: mintTestTurnId(),
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
      previous_turn_id: 'none',
      abortController: new AbortController(),
      resolver: makeTestResolver({ extraCapabilities: [capability], llmCreate }),
    });

    const eventTypes: string[] = [];
    let sentContinue = false;
    let listToolsCallsAtPause = 0;
    const iterator = turn.stream();
    let step = await withTimeout(iterator.next(), 1_000, 'initial tool execution');
    while (!step.done) {
      eventTypes.push(step.value.type);
      if (!sentContinue && step.value.type === EventType.TURN_UPDATE && step.value.state.status === 'paused') {
        listToolsCallsAtPause = listTools.mock.calls.length;
        await sendWithInbox(turn, store, [
          {
            type: EventType.USER_MCP_AUTH_CONTINUE,
            id: newEventId(),
            created_at: new Date().toISOString(),
          },
        ]);
        sentContinue = true;
      }
      step = await withTimeout(iterator.next(), 1_000, 'tool-execution auth continuation');
    }

    expect(sentContinue).toBe(true);
    expect(eventTypes.filter(type => type === EventType.MCP_AUTH_REQUIRED)).toHaveLength(1);
    expect(eventTypes.filter(type => type === EventType.USER_MCP_AUTH_CONTINUE)).toHaveLength(1);
    expect(listToolsCallsAtPause).toBeGreaterThan(0);
    expect(listTools).toHaveBeenCalledTimes(listToolsCallsAtPause);
    expect(callTool).toHaveBeenCalledTimes(1);
    expect(llmCreate).toHaveBeenCalledTimes(2);
    expect(turn.state.status).toBe('done');
  });

  it('queues continue without inspecting thread blocking state', async () => {
    const store = new InMemorySessionStore();
    const sessions = new Sessions({ sessionStore: store });
    const session = await sessions.create({
      tenant_id: 'tenant-1',
      session_id: 's1',
      created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
      agent: { type: 'inline', spec: makeAgentSpec() },
      external_id: null,
    });
    const turn = await session.createTurn({
      turn_id: mintTestTurnId(),
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
      previous_turn_id: 'none',
      abortController: new AbortController(),
      resolver: makeTestResolver(),
    });

    await expect(
      sendWithInbox(turn, store, [
        {
          type: EventType.USER_MCP_AUTH_CONTINUE,
          id: newEventId(),
          created_at: new Date().toISOString(),
        },
      ]),
    ).resolves.toBeUndefined();
  });
});

describe('TurnResourceResolver MCP connector binding', () => {
  const URL_A = 'https://mcp-a.example.com/github';
  const URL_B = 'https://mcp-b.example.com/github';
  const spec = AgentSpecSchema.parse({
    model: { type: 'fixed', name: 'test-provider/test-model' },
    instructions: 'test',
    mcp_servers: [{ name: 'github' }],
  });

  /** Resolver whose only MCP server `github` resolves to `url`. */
  function makeConnectorResolver(url: string): TurnResourceResolver {
    return new TurnResourceResolver({
      llm: () => Promise.reject(new Error('llm not expected')),
      mcp: name => Promise.resolve(name === 'github' ? { name: 'github', description: 'GitHub MCP', url } : undefined),
      mcpRequestTimeoutMs: 5_000,
      mcpConnectTimeoutMs: 5_000,
      modelRouting: undefined,
      logger: makeSilentLogger(),
    });
  }

  /** Completed previous turn whose snapshot holds the given persisted MCP server records. */
  function makePreviousTurn(mcpServers: Record<string, MCPServerInitInfo>): TurnRecord {
    const now = new Date();
    return {
      turn_id: 'turn-prev',
      session_id: 's1',
      first_turn_id: 'turn-prev',
      ancestor_ids: [],
      previous_turn_id: null,
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      state: { status: 'done', output: null, required_actions: [], completed_at: now.toISOString() },
      input: [],
      created_at: now,
      updated_at: now,
      custom: null,
      snapshot: {
        ...createInitialTurnMetricsCheckpoint(now.toISOString()),
        threads: {},
        mcp_servers: mcpServers,
        sandbox_info: null,
      },
    };
  }

  /** Resolves the `github` tool set for a turn that follows `previousTurn`, with `url` as the current connector. */
  async function resolveGithubToolSet(url: string, previousTurn: TurnRecord) {
    const resolved = await makeConnectorResolver(url).resolveAgentDefinition({
      spec,
      previousTurn,
      signal: new AbortController().signal,
      tracing: NOOP_AGENT_TRACING,
    });
    const toolSet = resolved.definition.toolSets?.[0];
    expect(toolSet).toBeDefined();
    return toolSet;
  }

  it('carries over approval_policies and session_id when connector_fingerprint matches', async () => {
    const previousTurn = makePreviousTurn({
      github: {
        id: 'github',
        name: 'github',
        session_id: 'mcp-sess-1',
        connector_fingerprint: computeConnectorFingerprint(URL_A),
        approval_policies: { create_pr: { type: 'allow_session' } },
      },
    });

    const toolSet = await resolveGithubToolSet(URL_A, previousTurn);

    expect(toolSet?.getApprovalPolicies()).toEqual({ create_pr: { type: 'allow_session' } });
  });

  it('drops approval_policies and session_id when connector_fingerprint mismatches', async () => {
    const previousTurn = makePreviousTurn({
      github: {
        id: 'github',
        name: 'github',
        session_id: 'mcp-sess-1',
        connector_fingerprint: computeConnectorFingerprint(URL_A),
        approval_policies: { create_pr: { type: 'allow_session' } },
      },
    });

    const toolSet = await resolveGithubToolSet(URL_B, previousTurn);

    expect(toolSet?.getApprovalPolicies()).toEqual({});
  });

  it('carries over approval_policies and session_id for legacy snapshots without connector_fingerprint', async () => {
    const previousTurn = makePreviousTurn({
      github: {
        id: 'github',
        name: 'github',
        session_id: 'mcp-sess-1',
        approval_policies: { create_pr: { type: 'allow_session' } },
      },
    });

    const toolSet = await resolveGithubToolSet(URL_A, previousTurn);

    expect(toolSet?.getApprovalPolicies()).toEqual({ create_pr: { type: 'allow_session' } });
  });

  it('gives the same fingerprint for the same URL and a different one for a different URL', () => {
    const connection = { name: 'github', description: '', url: URL_A };
    const signal = new AbortController().signal;
    const logger = makeSilentLogger();
    const requestTimeoutMs = 5_000;
    const connectTimeoutMs = 5_000;
    const mcpA = new RemoteMCP({ id: 'github', connection, requestTimeoutMs, connectTimeoutMs, logger, signal });
    const mcpB = new RemoteMCP({
      id: 'github',
      connection: { ...connection, url: URL_B },
      requestTimeoutMs,
      connectTimeoutMs,
      logger,
      signal,
    });

    expect(mcpA.connectorFingerprint).toBe(computeConnectorFingerprint(URL_A));
    expect(mcpA.connectorFingerprint).not.toBe(mcpB.connectorFingerprint);
  });
});
