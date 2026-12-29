/** Pause on write_note approval, then resume after allow or deny. */
import { EventType, newEventId, type MCPServerInitInfo } from '../../src/core/events/schema';
import { getEmptyUsage } from '../../src/core/llm/LLMTypes';
import type { IToolSet, ToolSource } from '../../src/core/mcp/IMCPServer';
import { toolResultResponse } from '../../src/core/mcp/IMCPServer';
import { ToolSet } from '../../src/core/mcp/ToolSet';
import { AgentThread } from '../../src/core/runtime/AgentThread';
import { InternalEventType, type AgentThreadConstructorInput } from '../../src/core/runtime/AgentThread.types';
import { AgentThreadOrchestrator } from '../../src/core/runtime/AgentThreadOrchestrator';
import {
  CodeModeApprovalBroker,
  TURN_CLOSED_DENIAL_REASON,
} from '../../src/core/sandbox/codeMode/CodeModeApprovalBroker';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import { makeMockIMCPServer, makeSilentLogger, TEST_MODEL_NAME } from '../core/harnessMocks';
import {
  driveUntilPauseOrDone,
  llmCreateInputs,
  textReplyStream,
  threadModelClient,
  WRITE_NOTE_ARGUMENTS,
  WRITE_NOTE_CALL_ID,
  WRITE_NOTE_RESULT,
  WRITE_NOTE_TOOL_NAME,
  writeNoteToolCallStream,
} from './helpers/helpers';

/** notes MCP server exposing an approval-gated write_note tool. */
function makeWriteNoteSource(callTool: ToolSource['callTool']): ToolSource {
  return {
    name: 'notes',
    id: 'notes',
    serverClass: 'remote',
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

const GATED_WRITE_NOTE_SELECTORS = {
  enableTools: ['@all'],
  disableTools: [],
  preloadTools: [],
  requireApprovalForTools: [WRITE_NOTE_TOOL_NAME],
};

/** Approval-gated write_note tool set; `callTool` spy proves allow runs the source and deny does not. */
function makeApprovalGatedWriteNoteToolSet(): {
  toolSet: IToolSet;
  callTool: jest.Mock;
} {
  const callTool = jest.fn(() => Promise.resolve(toolResultResponse({ text: WRITE_NOTE_RESULT })));
  return {
    toolSet: new ToolSet({
      source: makeWriteNoteSource(callTool),
      selectors: GATED_WRITE_NOTE_SELECTORS,
      preload: true,
      approvalPolicies: undefined,
    }),
    callTool,
  };
}

const ROOT_ID = 'thread_root';
const DENY_REASON = 'not allowed in this test';
/** ToolSet deny → isError path wraps the text payload again for context. */
const DENY_TOOL_CONTENT = JSON.stringify({
  error: [{ type: 'text', text: JSON.stringify({ error: `User denied tool call: ${DENY_REASON}` }) }],
});
const INSTRUCTION = 'You are running in a test setup.';

const WRITE_NOTE_TOOLS = [{ function: { name: WRITE_NOTE_TOOL_NAME } }];

const EXPECTED_TURN_1_EVENTS = [
  { type: EventType.MODEL_MESSAGE, thread_id: ROOT_ID },
  { type: EventType.MODEL_MESSAGE_DELTA, thread_id: ROOT_ID },
  {
    type: InternalEventType.AGENT_CONTEXT_APPEND,
    thread_id: ROOT_ID,
    context: [
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: WRITE_NOTE_CALL_ID,
            type: 'function',
            function: { name: WRITE_NOTE_TOOL_NAME, arguments: WRITE_NOTE_ARGUMENTS },
          },
        ],
      },
    ],
  },
  {
    type: EventType.TOOL_APPROVAL_REQUIRED,
    thread_id: ROOT_ID,
    tool_calls: [{ id: WRITE_NOTE_CALL_ID }],
  },
];

const EXPECTED_TURN_1_LLM_INPUT = [
  {
    tools: WRITE_NOTE_TOOLS,
    messages: [
      { role: 'system', content: expect.stringContaining(INSTRUCTION) },
      { role: 'user', content: 'hello' },
    ],
  },
];

describe('orchestration: pause then resume on tool approval', () => {
  describe('allow', () => {
    const ROOT_FINAL = 'note saved';

    const EXPECTED_TURN_2_EVENTS = [
      // Queued approval: context decision + echo on AGENT_CONTEXT_APPEND.applied_user_events.
      {
        type: InternalEventType.AGENT_CONTEXT_APPEND,
        thread_id: ROOT_ID,
        context: [
          {
            type: EventType.USER_TOOL_APPROVAL,
            tool_call_id: WRITE_NOTE_CALL_ID,
            approval: { status: 'allow' },
          },
        ],
        applied_user_events: [
          {
            type: EventType.USER_TOOL_APPROVAL,
            thread_id: ROOT_ID,
            tool_call_id: WRITE_NOTE_CALL_ID,
            approval: { status: 'allow' },
          },
        ],
      },
      { type: EventType.TOOL_RESPONSE, thread_id: ROOT_ID, tool_call_id: WRITE_NOTE_CALL_ID },
      {
        type: InternalEventType.AGENT_CONTEXT_APPEND,
        thread_id: ROOT_ID,
        context: [{ role: 'tool', tool_call_id: WRITE_NOTE_CALL_ID, content: WRITE_NOTE_RESULT }],
      },
      { type: EventType.MODEL_MESSAGE, thread_id: ROOT_ID },
      { type: EventType.MODEL_MESSAGE_DELTA, thread_id: ROOT_ID, content: ROOT_FINAL },
      {
        type: InternalEventType.AGENT_CONTEXT_APPEND,
        thread_id: ROOT_ID,
        context: [{ role: 'assistant', content: ROOT_FINAL }],
      },
      { type: InternalEventType.AGENT_DONE, thread_id: ROOT_ID, status: 'done' },
    ];

    const TURN_2_OUTPUT = {
      output: { thread_id: ROOT_ID, content: ROOT_FINAL },
    };

    const EXPECTED_TURN_2_INPUT = {
      tools: WRITE_NOTE_TOOLS,
      messages: [
        { role: 'system', content: expect.stringContaining(INSTRUCTION) },
        { role: 'user', content: 'hello' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: WRITE_NOTE_CALL_ID,
              type: 'function',
              function: { name: WRITE_NOTE_TOOL_NAME, arguments: WRITE_NOTE_ARGUMENTS },
            },
          ],
        },
        { role: 'tool', tool_call_id: WRITE_NOTE_CALL_ID, content: WRITE_NOTE_RESULT },
      ],
    };

    it('pauses for write_note approval, then finishes after allow', async () => {
      const { orchestrator, thread, callTool } = makeApprovalHarness(ROOT_FINAL);

      for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
        void _event;
      }
      const iterator = orchestrator.execute({ signal: new AbortController().signal });

      const paused = await driveUntilPauseOrDone(iterator);
      expect(paused.kind).toBe('paused');
      expect(paused.events).toMatchObject(EXPECTED_TURN_1_EVENTS);
      expect(llmCreateInputs(threadModelClient(thread))).toMatchObject(EXPECTED_TURN_1_LLM_INPUT);
      expect(callTool).not.toHaveBeenCalled();

      // Resume the SAME execute(): enqueue the approval via send() (drain the generator so the
      // enqueue runs), then wake the parked executor — no new execute().
      for await (const _batch of orchestrator.send([
        {
          type: EventType.USER_TOOL_APPROVAL,
          id: newEventId(),
          created_at: new Date().toISOString(),
          thread_id: ROOT_ID,
          tool_call_id: WRITE_NOTE_CALL_ID,
          approval: { status: 'allow' },
        },
      ])) {
        void _batch;
      }
      orchestrator.wake();

      const resumed = await driveUntilPauseOrDone(iterator);
      expect(resumed.kind).toBe('done');
      if (resumed.kind !== 'done') {
        throw new Error('expected turn to finish after allow');
      }
      expect(resumed.events).toMatchObject(EXPECTED_TURN_2_EVENTS);
      expect(resumed.result).toMatchObject(TURN_2_OUTPUT);
      expect(resumed.result.root_agent_error).toBeUndefined();
      expect(callTool).toHaveBeenCalledTimes(1);
      expect(llmCreateInputs(threadModelClient(thread))).toMatchObject([
        ...EXPECTED_TURN_1_LLM_INPUT,
        EXPECTED_TURN_2_INPUT,
      ]);
    });
  });

  describe('deny', () => {
    const ROOT_FINAL = 'ok, I will not write the note';

    const EXPECTED_TURN_2_EVENTS = [
      // Queued deny: context decision + echo on AGENT_CONTEXT_APPEND.applied_user_events.
      {
        type: InternalEventType.AGENT_CONTEXT_APPEND,
        thread_id: ROOT_ID,
        context: [
          {
            type: EventType.USER_TOOL_APPROVAL,
            tool_call_id: WRITE_NOTE_CALL_ID,
            approval: { status: 'deny', reason: DENY_REASON },
          },
        ],
        applied_user_events: [
          {
            type: EventType.USER_TOOL_APPROVAL,
            thread_id: ROOT_ID,
            tool_call_id: WRITE_NOTE_CALL_ID,
            approval: { status: 'deny', reason: DENY_REASON },
          },
        ],
      },
      { type: EventType.TOOL_RESPONSE, thread_id: ROOT_ID, tool_call_id: WRITE_NOTE_CALL_ID },
      {
        type: InternalEventType.AGENT_CONTEXT_APPEND,
        thread_id: ROOT_ID,
        context: [{ role: 'tool', tool_call_id: WRITE_NOTE_CALL_ID, content: DENY_TOOL_CONTENT }],
      },
      { type: EventType.MODEL_MESSAGE, thread_id: ROOT_ID },
      { type: EventType.MODEL_MESSAGE_DELTA, thread_id: ROOT_ID, content: ROOT_FINAL },
      {
        type: InternalEventType.AGENT_CONTEXT_APPEND,
        thread_id: ROOT_ID,
        context: [{ role: 'assistant', content: ROOT_FINAL }],
      },
      { type: InternalEventType.AGENT_DONE, thread_id: ROOT_ID, status: 'done' },
    ];

    const TURN_2_OUTPUT = {
      output: { thread_id: ROOT_ID, content: ROOT_FINAL },
    };

    const EXPECTED_TURN_2_INPUT = {
      tools: WRITE_NOTE_TOOLS,
      messages: [
        { role: 'system', content: expect.stringContaining(INSTRUCTION) },
        { role: 'user', content: 'hello' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: WRITE_NOTE_CALL_ID,
              type: 'function',
              function: { name: WRITE_NOTE_TOOL_NAME, arguments: WRITE_NOTE_ARGUMENTS },
            },
          ],
        },
        { role: 'tool', tool_call_id: WRITE_NOTE_CALL_ID, content: DENY_TOOL_CONTENT },
      ],
    };

    it('pauses for write_note approval, then finishes after deny without running the tool', async () => {
      const { orchestrator, thread, callTool } = makeApprovalHarness(ROOT_FINAL);

      for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
        void _event;
      }
      const iterator = orchestrator.execute({ signal: new AbortController().signal });

      const paused = await driveUntilPauseOrDone(iterator);
      expect(paused.kind).toBe('paused');
      expect(paused.events).toMatchObject(EXPECTED_TURN_1_EVENTS);
      expect(callTool).not.toHaveBeenCalled();

      // Resume the SAME execute() with a deny decision, then wake the parked executor.
      for await (const _batch of orchestrator.send([
        {
          type: EventType.USER_TOOL_APPROVAL,
          id: newEventId(),
          created_at: new Date().toISOString(),
          thread_id: ROOT_ID,
          tool_call_id: WRITE_NOTE_CALL_ID,
          approval: { status: 'deny', reason: DENY_REASON },
        },
      ])) {
        void _batch;
      }
      orchestrator.wake();

      const resumed = await driveUntilPauseOrDone(iterator);
      expect(resumed.kind).toBe('done');
      if (resumed.kind !== 'done') {
        throw new Error('expected turn to finish after deny');
      }
      expect(resumed.events).toMatchObject(EXPECTED_TURN_2_EVENTS);
      expect(resumed.result).toMatchObject(TURN_2_OUTPUT);
      expect(resumed.result.root_agent_error).toBeUndefined();
      expect(callTool).not.toHaveBeenCalled();
      expect(llmCreateInputs(threadModelClient(thread))).toMatchObject([
        ...EXPECTED_TURN_1_LLM_INPUT,
        EXPECTED_TURN_2_INPUT,
      ]);
    });
  });
});

const POLICY_SERVER_NAME = 'notes';

describe('orchestration: a policy that lands mid-pause resolves an existing pending approval', () => {
  const ROOT_FINAL = 'note saved';

  const EXPECTED_POLICY_RESUME_EVENTS = [
    // Policy apply: auto-allow context append + policy echo. (mcp_servers_patches empty — no MCP_INITIALIZE.)
    {
      type: InternalEventType.APPROVAL_POLICY_APPLY,
      event: {
        type: EventType.USER_TOOL_APPROVAL_POLICY,
        policies: [{ server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } }],
      },
      context_appends: [
        {
          thread_id: ROOT_ID,
          context: [
            {
              type: EventType.USER_TOOL_APPROVAL,
              tool_call_id: WRITE_NOTE_CALL_ID,
              approval: { status: 'allow' },
            },
          ],
        },
      ],
    },
    { type: EventType.TOOL_RESPONSE, thread_id: ROOT_ID, tool_call_id: WRITE_NOTE_CALL_ID },
    {
      type: InternalEventType.AGENT_CONTEXT_APPEND,
      thread_id: ROOT_ID,
      context: [{ role: 'tool', tool_call_id: WRITE_NOTE_CALL_ID, content: WRITE_NOTE_RESULT }],
    },
    { type: EventType.MODEL_MESSAGE, thread_id: ROOT_ID },
    { type: EventType.MODEL_MESSAGE_DELTA, thread_id: ROOT_ID, content: ROOT_FINAL },
    {
      type: InternalEventType.AGENT_CONTEXT_APPEND,
      thread_id: ROOT_ID,
      context: [{ role: 'assistant', content: ROOT_FINAL }],
    },
    { type: InternalEventType.AGENT_DONE, thread_id: ROOT_ID, status: 'done' },
  ];

  it('sends only a policy (no decision) and the pending call runs via auto-allow', async () => {
    const { orchestrator, callTool, toolSet } = makeApprovalHarnessWithUserToolSet(ROOT_FINAL);

    for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
      void _event;
    }
    const iterator = orchestrator.execute({ signal: new AbortController().signal });

    const paused = await driveUntilPauseOrDone(iterator);
    expect(paused.kind).toBe('paused');
    expect(paused.events).toMatchObject(EXPECTED_TURN_1_EVENTS);
    expect(callTool).not.toHaveBeenCalled();

    // Resume the SAME execute() with ONLY a policy — no USER_TOOL_APPROVAL decision for the call.
    for await (const _batch of orchestrator.send([
      {
        type: EventType.USER_TOOL_APPROVAL_POLICY,
        id: newEventId(),
        created_at: new Date().toISOString(),
        policies: [{ server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } }],
      },
    ])) {
      void _batch;
    }
    orchestrator.wake();

    const resumed = await driveUntilPauseOrDone(iterator);
    expect(resumed.kind).toBe('done');
    if (resumed.kind !== 'done') {
      throw new Error('expected turn to finish after the policy landed');
    }
    expect(resumed.events).toMatchObject(EXPECTED_POLICY_RESUME_EVENTS);
    expect(resumed.events[0]).toMatchObject({
      type: InternalEventType.APPROVAL_POLICY_APPLY,
      event: { type: EventType.USER_TOOL_APPROVAL_POLICY },
      tool_approval_events: [
        {
          type: EventType.USER_TOOL_APPROVAL,
          thread_id: ROOT_ID,
          tool_call_id: WRITE_NOTE_CALL_ID,
          approval: { status: 'allow' },
        },
      ],
    });
    // The policy was applied by execute()'s drain, not by send().
    expect(toolSet.getApprovalPolicies()).toEqual({ [WRITE_NOTE_TOOL_NAME]: { type: 'allow_session' } });
    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it('patches the policy onto the MCP server record from the previous turn', async () => {
    const { orchestrator, callTool } = makeApprovalHarnessWithUserToolSet(ROOT_FINAL, [
      {
        id: 'notes',
        name: POLICY_SERVER_NAME,
        session_id: 'mcp-session',
        transport_type: 'streamable-http',
      },
    ]);

    for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
      void _event;
    }
    const iterator = orchestrator.execute({ signal: new AbortController().signal });
    expect((await driveUntilPauseOrDone(iterator)).kind).toBe('paused');

    for await (const _batch of orchestrator.send([
      {
        type: EventType.USER_TOOL_APPROVAL_POLICY,
        id: newEventId(),
        created_at: new Date().toISOString(),
        policies: [{ server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } }],
      },
    ])) {
      void _batch;
    }
    orchestrator.wake();

    const resumed = await driveUntilPauseOrDone(iterator);
    expect(resumed.kind).toBe('done');
    if (resumed.kind !== 'done') {
      throw new Error('expected turn to finish after the policy landed');
    }
    expect(resumed.events[0]).toMatchObject({
      type: InternalEventType.APPROVAL_POLICY_APPLY,
      mcp_servers_patches: [
        {
          id: 'notes',
          name: POLICY_SERVER_NAME,
          session_id: 'mcp-session',
          transport_type: 'streamable-http',
          approval_policies: { [WRITE_NOTE_TOOL_NAME]: { type: 'allow_session' } },
        },
      ],
    });
    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it('applies a decision and policy in accepted order', async () => {
    const { orchestrator, callTool } = makeApprovalHarnessWithUserToolSet(ROOT_FINAL);

    for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
      void _event;
    }
    const iterator = orchestrator.execute({ signal: new AbortController().signal });
    expect((await driveUntilPauseOrDone(iterator)).kind).toBe('paused');

    const createdAt = new Date().toISOString();
    for await (const _batch of orchestrator.send([
      {
        type: EventType.USER_TOOL_APPROVAL,
        id: newEventId(),
        created_at: createdAt,
        thread_id: ROOT_ID,
        tool_call_id: WRITE_NOTE_CALL_ID,
        approval: { status: 'deny', reason: DENY_REASON },
      },
      {
        type: EventType.USER_TOOL_APPROVAL_POLICY,
        id: newEventId(),
        created_at: createdAt,
        policies: [{ server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } }],
      },
    ])) {
      void _batch;
    }
    orchestrator.wake();

    const resumed = await driveUntilPauseOrDone(iterator);
    expect(resumed.kind).toBe('done');
    if (resumed.kind !== 'done') {
      throw new Error('expected turn to finish after the decision and policy landed');
    }
    const appliedTypes: string[] = [];
    for (const event of resumed.events) {
      if (event.type === InternalEventType.AGENT_CONTEXT_APPEND) {
        for (const out of event.applied_user_events) {
          appliedTypes.push(out.type);
        }
      } else if (event.type === InternalEventType.APPROVAL_POLICY_APPLY) {
        appliedTypes.push(EventType.USER_TOOL_APPROVAL_POLICY);
      }
    }
    expect(appliedTypes).toEqual([EventType.USER_TOOL_APPROVAL, EventType.USER_TOOL_APPROVAL_POLICY]);
    expect(callTool).not.toHaveBeenCalled();
  });

  it('an expired policy does not resolve the pending call — the turn stays paused', async () => {
    const { orchestrator, callTool } = makeApprovalHarnessWithUserToolSet(ROOT_FINAL);

    for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
      void _event;
    }
    const abortController = new AbortController();
    const iterator = orchestrator.execute({ signal: abortController.signal });

    const paused = await driveUntilPauseOrDone(iterator);
    expect(paused.kind).toBe('paused');

    for await (const _batch of orchestrator.send([
      {
        type: EventType.USER_TOOL_APPROVAL_POLICY,
        id: newEventId(),
        created_at: new Date().toISOString(),
        policies: [
          {
            server_name: POLICY_SERVER_NAME,
            name: WRITE_NOTE_TOOL_NAME,
            policy: { type: 'allow_session', expire_at: '2000-01-01T00:00:00.000Z' },
          },
        ],
      },
    ])) {
      void _batch;
    }
    orchestrator.wake();

    // The policy is still accepted + echoed (acceptance != coverage), but it covers nothing
    // (expired), so the call stays paused without emitting another paused transition.
    const commit = await iterator.next();
    expect(commit).toMatchObject({
      done: false,
      value: {
        type: InternalEventType.APPROVAL_POLICY_APPLY,
        event: {
          type: EventType.USER_TOOL_APPROVAL_POLICY,
          policies: [
            {
              server_name: POLICY_SERVER_NAME,
              name: WRITE_NOTE_TOOL_NAME,
              policy: { type: 'allow_session', expire_at: '2000-01-01T00:00:00.000Z' },
            },
          ],
        },
        context_appends: [],
      },
    });
    expect(callTool).not.toHaveBeenCalled();

    const finished = iterator.next();
    abortController.abort();
    await expect(finished).resolves.toMatchObject({ done: true });
  });

  it('applies a policy to a system tool set that supports approval policies', async () => {
    const { orchestrator, callTool, toolSet } = makeApprovalHarness(ROOT_FINAL);

    for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
      void _event;
    }
    const iterator = orchestrator.execute({ signal: new AbortController().signal });
    expect((await driveUntilPauseOrDone(iterator)).kind).toBe('paused');

    for await (const _batch of orchestrator.send([
      {
        type: EventType.USER_TOOL_APPROVAL_POLICY,
        id: newEventId(),
        created_at: new Date().toISOString(),
        policies: [{ server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } }],
      },
    ])) {
      void _batch;
    }
    orchestrator.wake();

    const resumed = await driveUntilPauseOrDone(iterator);
    expect(resumed.kind).toBe('done');
    expect(toolSet.getApprovalPolicies()).toEqual({ [WRITE_NOTE_TOOL_NAME]: { type: 'allow_session' } });
    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it('send() rejects a policy for a system tool set whose capability does not support approvals', async () => {
    const { orchestrator } = makeApprovalHarness(ROOT_FINAL, [
      makeMockIMCPServer({ name: 'local-tools', preload: true }),
    ]);

    await expect(
      (async () => {
        for await (const _batch of orchestrator.send([
          {
            type: EventType.USER_TOOL_APPROVAL_POLICY,
            id: newEventId(),
            created_at: new Date().toISOString(),
            policies: [{ server_name: 'local-tools', name: 'tool_a', policy: { type: 'allow_session' } }],
          },
        ])) {
          void _batch;
        }
      })(),
    ).rejects.toThrow(/unknown server_name 'local-tools'/);
  });

  it('send() rejects a policy for an unknown server and applies nothing (fail-closed)', async () => {
    const { orchestrator, toolSet } = makeApprovalHarnessWithUserToolSet(ROOT_FINAL);

    await expect(
      (async () => {
        for await (const _batch of orchestrator.send([
          {
            type: EventType.USER_TOOL_APPROVAL_POLICY,
            id: newEventId(),
            created_at: new Date().toISOString(),
            policies: [
              { server_name: 'does-not-exist', name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } },
            ],
          },
        ])) {
          void _batch;
        }
      })(),
    ).rejects.toThrow(/unknown server_name/);
    expect(toolSet.getApprovalPolicies()).toEqual({});
  });
});

describe('orchestration: an allow_session policy that expires while a sibling call is paused', () => {
  const PUBLISH_TOOL_NAME = 'publish_post';
  const PUBLISH_CALL_ID = 'call-publish';
  const PUBLISH_RESULT = 'post published';
  const ROOT_FINAL = 'done';
  const TOOL_CALLS = [
    { id: PUBLISH_CALL_ID, type: 'function', function: { name: PUBLISH_TOOL_NAME, arguments: '{}' } },
    {
      id: WRITE_NOTE_CALL_ID,
      type: 'function',
      function: { name: WRITE_NOTE_TOOL_NAME, arguments: WRITE_NOTE_ARGUMENTS },
    },
  ];

  /** One assistant message calling publish_post (gated) and write_note (covered by a policy). */
  // eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
  async function* publishAndWriteNoteStream() {
    yield {
      id: 'chunk-publish-and-write-note',
      object: 'chat.completion.chunk',
      created: 0,
      model: 'test-model',
      choices: [
        {
          index: 0,
          delta: { role: 'assistant', tool_calls: TOOL_CALLS.map((call, index) => ({ index, ...call })) },
          finish_reason: 'tool_calls',
        },
      ],
    };
    return {
      output: { role: 'assistant', content: null, tool_calls: TOOL_CALLS },
      usage: getEmptyUsage(),
      finish_reason: 'tool_calls',
    };
  }

  /** Both tools are gated; write_note starts covered by an allow_session policy that has not expired. */
  function makePublishAndWriteNoteToolSet(): { toolSet: ToolSet; callTool: jest.Mock } {
    const callTool = jest.fn((params: { name: string }) =>
      Promise.resolve(
        toolResultResponse({ text: params.name === PUBLISH_TOOL_NAME ? PUBLISH_RESULT : WRITE_NOTE_RESULT }),
      ),
    );
    const source = makeWriteNoteSource(callTool);
    const toolSet = new ToolSet({
      source: {
        ...source,
        listTools: () =>
          Promise.resolve({
            result: {
              tools: [PUBLISH_TOOL_NAME, WRITE_NOTE_TOOL_NAME].map(name => ({
                name,
                inputSchema: { type: 'object' as const },
                preload: true,
              })),
            },
            newConnectionInfo: undefined,
          }),
        toolCallInfo: params =>
          Promise.resolve({
            type: 'mcp',
            mcp_server_id: 'notes',
            mcp_server_name: 'notes',
            original_tool_name: params.name,
          }),
      },
      selectors: { ...GATED_WRITE_NOTE_SELECTORS, requireApprovalForTools: [PUBLISH_TOOL_NAME, WRITE_NOTE_TOOL_NAME] },
      preload: true,
      approvalPolicies: {
        [WRITE_NOTE_TOOL_NAME]: { type: 'allow_session', expire_at: new Date(Date.now() + 60_000).toISOString() },
      },
    });
    return { toolSet, callTool };
  }

  it('does not run the uncovered call, reports it to the model, and finishes the turn', async () => {
    const gated = makePublishAndWriteNoteToolSet();
    const { toolSet } = gated;
    const { orchestrator, thread, callTool } = makeApprovalHarnessWithUserToolSet(ROOT_FINAL, undefined, {
      gated,
      firstReply: publishAndWriteNoteStream,
    });

    for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
      void _event;
    }
    const iterator = orchestrator.execute({ signal: new AbortController().signal });

    // Only publish_post waits for approval: write_note is covered by the live policy.
    const paused = await driveUntilPauseOrDone(iterator);
    expect(paused.kind).toBe('paused');
    expect(paused.events).toContainEqual(
      expect.objectContaining({
        type: EventType.TOOL_APPROVAL_REQUIRED,
        tool_calls: [expect.objectContaining({ id: PUBLISH_CALL_ID })],
      }),
    );

    // The user answers after the write_note policy has expired.
    toolSet.setApprovalPolicy(WRITE_NOTE_TOOL_NAME, { type: 'allow_session', expire_at: '2000-01-01T00:00:00.000Z' });
    for await (const _batch of orchestrator.send([
      {
        type: EventType.USER_TOOL_APPROVAL,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: ROOT_ID,
        tool_call_id: PUBLISH_CALL_ID,
        approval: { status: 'allow' },
      },
    ])) {
      void _batch;
    }
    orchestrator.wake();

    const resumed = await driveUntilPauseOrDone(iterator);
    expect(resumed.kind).toBe('done');
    if (resumed.kind !== 'done') {
      throw new Error('expected the turn to finish');
    }
    expect(resumed.result.root_agent_error).toBeUndefined();
    // The approved call ran; the call whose approval expired did not.
    expect(callTool.mock.calls.map(([params]) => params.name)).toEqual([PUBLISH_TOOL_NAME]);
    // Both calls get a result, and the model sees why write_note did not run.
    const expiredToolMessage = {
      role: 'tool',
      tool_call_id: WRITE_NOTE_CALL_ID,
      content: expect.stringContaining('Call the tool again to request approval'),
    };
    expect(resumed.events).toContainEqual(
      expect.objectContaining({
        type: InternalEventType.AGENT_CONTEXT_APPEND,
        context: [{ role: 'tool', tool_call_id: PUBLISH_CALL_ID, content: PUBLISH_RESULT }, expiredToolMessage],
      }),
    );
    expect(llmCreateInputs(threadModelClient(thread))[1]).toMatchObject({
      messages: expect.arrayContaining([expect.objectContaining(expiredToolMessage)]),
    });
  });
});

describe('orchestration: a policy that lands while the root is finishing', () => {
  const ROOT_FINAL = 'note saved';
  const drain = async (gen: AsyncIterable<unknown>): Promise<void> => {
    for await (const _ of gen) {
      void _;
    }
  };

  /**
   * Code Mode never pauses the turn for a gated call, so a grant arrives mid-batch and the root is
   * usually done before the mailbox would next be read. The grant has to be recorded anyway, or the
   * next turn starts without it and asks again.
   */
  it('is still recorded, so the next turn starts with it', async () => {
    const mcpServer: MCPServerInitInfo = {
      id: 'notes',
      name: POLICY_SERVER_NAME,
      session_id: 'mcp-session',
      transport_type: 'streamable-http',
    };
    // Ungated: the turn runs straight through, as it does while a script holds the gated call.
    const callTool = jest.fn();
    const toolSet = new ToolSet({
      source: makeWriteNoteSource(callTool),
      selectors: { ...GATED_WRITE_NOTE_SELECTORS, requireApprovalForTools: [] },
      preload: true,
      approvalPolicies: undefined,
    });
    const thread = new AgentThread({
      lastUsedModel: null,
      resolveLastUsedModel: null,
      definition: {
        instruction: INSTRUCTION,
        messages: undefined,
        responseFormat: undefined,
        iterationLimit: undefined,
        toolSets: [toolSet],
      },
      resolveModel: () =>
        Promise.resolve({
          model: {
            client: {
              create: jest
                .fn()
                .mockImplementationOnce(() => writeNoteToolCallStream())
                .mockImplementation(() => textReplyStream(ROOT_FINAL)),
              createNonStream: jest.fn(),
            },
            name: TEST_MODEL_NAME,
          },
          autoRouted: false,
          decision: null,
        }),
      threadId: ROOT_ID,
      title: 'orchestration-approval-policy-late',
      parent: undefined,
      agentInfo: undefined,
      context: undefined,
      currentContextUsage: undefined,
      preComputedCompletion: undefined,
      sandbox: undefined,
      capabilities: undefined,
      capabilityState: undefined,
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
    });
    const orchestrator = new AgentThreadOrchestrator({
      agentThreads: new Map([[thread.threadId, thread]]),
      createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent in policy test')),
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      pendingTurnEvents: [],
      mcpServers: [mcpServer],
    });
    // The user answers while the call is in flight, which is the only moment Code Mode offers.
    callTool.mockImplementation(async () => {
      await drain(
        orchestrator.send([
          {
            type: EventType.USER_TOOL_APPROVAL_POLICY,
            id: newEventId(),
            created_at: new Date().toISOString(),
            policies: [
              { server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } },
            ],
          },
        ]),
      );
      return toolResultResponse({ text: WRITE_NOTE_RESULT });
    });

    await drain(orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }]));
    const finished = await driveUntilPauseOrDone(orchestrator.execute({ signal: new AbortController().signal }));

    expect(finished.kind).toBe('done');
    expect(finished.events).toContainEqual(
      expect.objectContaining({
        type: InternalEventType.APPROVAL_POLICY_APPLY,
        mcp_servers_patches: [
          { ...mcpServer, approval_policies: { [WRITE_NOTE_TOOL_NAME]: { type: 'allow_session' } } },
        ],
      }),
    );
  });
});

describe('AgentThreadOrchestrator.send: approval policy validation', () => {
  // Policies target user MCP servers (definition.toolSets). send() validates them (fail-closed) and
  // enqueues; application happens later in execute()'s drain (covered by the policy-resume tests).
  let toolSet: IToolSet;
  let orchestrator: AgentThreadOrchestrator;

  const drain = async (gen: AsyncIterable<unknown>): Promise<void> => {
    for await (const _ of gen) {
      void _;
    }
  };

  const makeOrchestrator = (
    policyToolSet: IToolSet,
    codeModeApprovalBroker?: CodeModeApprovalBroker,
  ): AgentThreadOrchestrator => {
    const thread = new AgentThread({
      lastUsedModel: null,
      resolveLastUsedModel: null,
      definition: {
        instruction: INSTRUCTION,
        messages: undefined,
        responseFormat: undefined,
        iterationLimit: undefined,
        toolSets: [policyToolSet],
      },
      resolveModel: () =>
        Promise.resolve({
          model: {
            client: {
              create: jest.fn(),
              createNonStream: jest.fn(),
            },
            name: TEST_MODEL_NAME,
          },
          autoRouted: false,
          decision: null,
        }),
      threadId: ROOT_ID,
      title: 'orchestration-approval-policy',
      parent: undefined,
      agentInfo: undefined,
      context: undefined,
      currentContextUsage: undefined,
      preComputedCompletion: undefined,
      sandbox: undefined,
      capabilities: undefined,
      capabilityState: undefined,
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
    });
    return new AgentThreadOrchestrator({
      agentThreads: new Map([[thread.threadId, thread]]),
      createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent in policy test')),
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      pendingTurnEvents: [],
      mcpServers: [],
      ...(codeModeApprovalBroker === undefined ? {} : { codeModeApprovalBroker }),
    });
  };

  beforeEach(() => {
    toolSet = makeApprovalGatedWriteNoteToolSet().toolSet;
    orchestrator = makeOrchestrator(toolSet);
  });

  it('accepts a policy for a known server (does not throw; nothing applied until execute)', async () => {
    await expect(
      drain(
        orchestrator.send([
          {
            type: EventType.USER_TOOL_APPROVAL_POLICY,
            id: newEventId(),
            created_at: new Date().toISOString(),
            policies: [
              { server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } },
            ],
          },
        ]),
      ),
    ).resolves.toBeUndefined();
    // send() only enqueues; the ToolSet mutation happens in execute()'s drain.
    expect(toolSet.getApprovalPolicies()).toEqual({});
  });

  it('a remembered allow settles a parked Code Mode call without waiting for the drain', async () => {
    const approvals = new CodeModeApprovalBroker({ approvalTimeoutMs: 90_000 });
    const codeModeOrchestrator = makeOrchestrator(toolSet, approvals);
    const parked = approvals.open({
      threadId: ROOT_ID,
      toolCallId: 'call_cm_1',
      sandboxSourceToolCallId: 'call_exec_1',
      toolCall: {
        id: 'call_cm_1',
        type: 'function',
        function: { name: WRITE_NOTE_TOOL_NAME, arguments: JSON.stringify(WRITE_NOTE_ARGUMENTS) },
        tool_info: {
          type: 'mcp',
          server_id: 'notes',
          server_name: POLICY_SERVER_NAME,
          name: WRITE_NOTE_TOOL_NAME,
        },
      },
    });

    await drain(
      codeModeOrchestrator.send([
        {
          type: EventType.USER_TOOL_APPROVAL_POLICY,
          id: newEventId(),
          created_at: new Date().toISOString(),
          policies: [
            { server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } },
          ],
        },
      ]),
    );

    // The script is blocked inside its exec, so the batch never settles and the mailbox never
    // drains. Waiting for it would leave the call parked until the exec timeout killed it.
    await expect(parked).resolves.toEqual({ decision: { status: 'allow' }, cause: 'user' });
    // The gate the script hits next is the tool set's own policy, so the grant has to land here too.
    expect(toolSet.getApprovalPolicies()).toEqual({ [WRITE_NOTE_TOOL_NAME]: { type: 'allow_session' } });
  });

  it('an expired allow_session policy does not settle a parked Code Mode call', async () => {
    const approvals = new CodeModeApprovalBroker({ approvalTimeoutMs: 90_000 });
    const codeModeOrchestrator = makeOrchestrator(toolSet, approvals);
    const settled = jest.fn();
    void approvals
      .open({
        threadId: ROOT_ID,
        toolCallId: 'call_cm_expired',
        sandboxSourceToolCallId: 'call_exec_1',
        toolCall: {
          id: 'call_cm_expired',
          type: 'function',
          function: { name: WRITE_NOTE_TOOL_NAME, arguments: JSON.stringify(WRITE_NOTE_ARGUMENTS) },
          tool_info: {
            type: 'mcp',
            server_id: 'notes',
            server_name: POLICY_SERVER_NAME,
            name: WRITE_NOTE_TOOL_NAME,
          },
        },
      })
      .then(settled);

    await drain(
      codeModeOrchestrator.send([
        {
          type: EventType.USER_TOOL_APPROVAL_POLICY,
          id: newEventId(),
          created_at: new Date().toISOString(),
          policies: [
            {
              server_name: POLICY_SERVER_NAME,
              name: WRITE_NOTE_TOOL_NAME,
              policy: { type: 'allow_session', expire_at: '2000-01-01T00:00:00.000Z' },
            },
          ],
        },
      ]),
    );
    await Promise.resolve();

    expect(settled).not.toHaveBeenCalled();
    expect(toolSet.hasApplicableApprovalPolicy(WRITE_NOTE_TOOL_NAME)).toBe(false);
  });

  it('applies last-write-wins within a single policy batch before resolving Code Mode calls', async () => {
    const approvals = new CodeModeApprovalBroker({ approvalTimeoutMs: 90_000 });
    const codeModeOrchestrator = makeOrchestrator(toolSet, approvals);
    const settled = jest.fn();
    const parked = approvals.open({
      threadId: ROOT_ID,
      toolCallId: 'call_cm_lww',
      sandboxSourceToolCallId: 'call_exec_1',
      toolCall: {
        id: 'call_cm_lww',
        type: 'function',
        function: { name: WRITE_NOTE_TOOL_NAME, arguments: JSON.stringify(WRITE_NOTE_ARGUMENTS) },
        tool_info: {
          type: 'mcp',
          server_id: 'notes',
          server_name: POLICY_SERVER_NAME,
          name: WRITE_NOTE_TOOL_NAME,
        },
      },
    });
    void parked.then(settled);

    // Valid allow followed by an expired policy in the same batch: last write (expired) wins.
    await drain(
      codeModeOrchestrator.send([
        {
          type: EventType.USER_TOOL_APPROVAL_POLICY,
          id: newEventId(),
          created_at: new Date().toISOString(),
          policies: [
            { server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } },
            {
              server_name: POLICY_SERVER_NAME,
              name: WRITE_NOTE_TOOL_NAME,
              policy: { type: 'allow_session', expire_at: '2000-01-01T00:00:00.000Z' },
            },
          ],
        },
      ]),
    );
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    // Expired policy followed by a valid allow in the same batch: last write (allow) wins.
    await drain(
      codeModeOrchestrator.send([
        {
          type: EventType.USER_TOOL_APPROVAL_POLICY,
          id: newEventId(),
          created_at: new Date().toISOString(),
          policies: [
            {
              server_name: POLICY_SERVER_NAME,
              name: WRITE_NOTE_TOOL_NAME,
              policy: { type: 'allow_session', expire_at: '2000-01-01T00:00:00.000Z' },
            },
            { server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } },
          ],
        },
      ]),
    );
    await expect(parked).resolves.toEqual({ decision: { status: 'allow' }, cause: 'user' });
  });

  it('rejects an unknown server name and enqueues nothing (fail-closed)', async () => {
    await expect(
      drain(
        orchestrator.send([
          {
            type: EventType.USER_TOOL_APPROVAL_POLICY,
            id: newEventId(),
            created_at: new Date().toISOString(),
            policies: [
              { server_name: POLICY_SERVER_NAME, name: WRITE_NOTE_TOOL_NAME, policy: { type: 'allow_session' } },
              { server_name: 'does-not-exist', name: 'whatever', policy: { type: 'allow_session' } },
            ],
          },
        ]),
      ),
    ).rejects.toThrow(/unknown server_name/);
    // Validation runs before enqueue, so nothing was queued or applied.
    expect(toolSet.getApprovalPolicies()).toEqual({});
  });
});

describe('ToolSet: policy-aware is_approval_required', () => {
  const writeNoteParams = { name: WRITE_NOTE_TOOL_NAME, arguments: { text: 'hi' } };

  it('requires approval by default for a gated tool', async () => {
    const { toolSet } = makeApprovalGatedWriteNoteToolSet();
    const info = await toolSet.toolCallInfo(writeNoteParams);
    expect(info.is_approval_required).toBe(true);
  });

  it('without an applicable policy, callTool returns approvalRequired and does not run the tool', async () => {
    const { toolSet, callTool } = makeApprovalGatedWriteNoteToolSet();
    const response = await toolSet.callTool(writeNoteParams);
    expect('approvalRequired' in response).toBe(true);
    expect(callTool).not.toHaveBeenCalled();
  });

  it('an applicable policy auto-allows: no approval flag, callTool runs without a decision', async () => {
    const { toolSet, callTool } = makeApprovalGatedWriteNoteToolSet();
    toolSet.setApprovalPolicy(WRITE_NOTE_TOOL_NAME, { type: 'allow_session' });

    const info = await toolSet.toolCallInfo(writeNoteParams);
    expect(info.is_approval_required).toBe(false);

    const response = await toolSet.callTool(writeNoteParams);
    expect('approvalRequired' in response).toBe(false);
    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it('an unexpired policy auto-allows', async () => {
    const { toolSet } = makeApprovalGatedWriteNoteToolSet();
    toolSet.setApprovalPolicy(WRITE_NOTE_TOOL_NAME, {
      type: 'allow_session',
      expire_at: '2099-01-01T00:00:00.000Z',
    });
    const info = await toolSet.toolCallInfo(writeNoteParams);
    expect(info.is_approval_required).toBe(false);
  });

  it('an expired policy still requires approval', async () => {
    const { toolSet } = makeApprovalGatedWriteNoteToolSet();
    toolSet.setApprovalPolicy(WRITE_NOTE_TOOL_NAME, {
      type: 'allow_session',
      expire_at: '2000-01-01T00:00:00.000Z',
    });
    const info = await toolSet.toolCallInfo(writeNoteParams);
    expect(info.is_approval_required).toBe(true);
  });

  it('carries an applicable policy forward from the previous snapshot at construction', async () => {
    const toolSet = new ToolSet({
      source: makeWriteNoteSource(jest.fn()),
      selectors: GATED_WRITE_NOTE_SELECTORS,
      preload: true,
      approvalPolicies: { [WRITE_NOTE_TOOL_NAME]: { type: 'allow_session' } },
    });
    const info = await toolSet.toolCallInfo(writeNoteParams);
    expect(info.is_approval_required).toBe(false);
  });

  it('drops already-expired policies carried forward from the snapshot', async () => {
    const toolSet = new ToolSet({
      source: makeWriteNoteSource(jest.fn()),
      selectors: GATED_WRITE_NOTE_SELECTORS,
      preload: true,
      approvalPolicies: { [WRITE_NOTE_TOOL_NAME]: { type: 'allow_session', expire_at: '2000-01-01T00:00:00.000Z' } },
    });
    // Pruned at seed, so it is neither exposed nor auto-allowing.
    expect(toolSet.getApprovalPolicies()).toEqual({});
    const info = await toolSet.toolCallInfo(writeNoteParams);
    expect(info.is_approval_required).toBe(true);
  });
});

function makeApprovalHarness(
  finalReply: string,
  extraSystemToolSets: IToolSet[] = [],
): {
  orchestrator: AgentThreadOrchestrator;
  thread: AgentThread;
  callTool: jest.Mock;
  toolSet: IToolSet;
} {
  const { toolSet, callTool } = makeApprovalGatedWriteNoteToolSet();
  const agentThreadInput: AgentThreadConstructorInput = {
    lastUsedModel: null,
    resolveLastUsedModel: null,
    definition: {
      instruction: INSTRUCTION,
      messages: undefined,
      responseFormat: undefined,
      iterationLimit: undefined,
      toolSets: undefined,
    },
    resolveModel: () =>
      Promise.resolve({
        model: {
          client: {
            create: jest
              .fn()
              .mockImplementationOnce(() => writeNoteToolCallStream())
              .mockImplementation(() => textReplyStream(finalReply)),
            createNonStream: jest.fn(),
          },
          name: TEST_MODEL_NAME,
        },
        autoRouted: false,
        decision: null,
      }),
    threadId: ROOT_ID,
    title: 'orchestration-approval',
    parent: undefined,
    agentInfo: undefined,
    context: undefined,
    currentContextUsage: undefined,
    preComputedCompletion: undefined,
    sandbox: undefined,
    capabilities: [
      {
        systemToolSets: [toolSet],
        preSendProcessors: undefined,
        preLLMProcessors: undefined,
        preLLMEphemeralProcessors: undefined,
        postToolCallProcessors: undefined,
        toolResponseProcessors: undefined,
        instructionBuilders: undefined,
      },
      { systemToolSets: extraSystemToolSets },
    ],
    capabilityState: undefined,
    tracing: NOOP_AGENT_TRACING,
    logger: makeSilentLogger(),
  };

  const thread = new AgentThread(agentThreadInput);
  const orchestrator = new AgentThreadOrchestrator({
    agentThreads: new Map([[thread.threadId, thread]]),
    createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent in approval test')),
    tracing: NOOP_AGENT_TRACING,
    logger: makeSilentLogger(),
    pendingTurnEvents: [],
    mcpServers: [],
  });
  return { orchestrator, thread, callTool, toolSet };
}

function makeApprovalHarnessWithUserToolSet(
  finalReply: string,
  mcpServers?: MCPServerInitInfo[],
  {
    gated = makeApprovalGatedWriteNoteToolSet(),
    firstReply = writeNoteToolCallStream,
  }: {
    gated?: { toolSet: IToolSet; callTool: jest.Mock };
    firstReply?: () => AsyncGenerator<unknown, unknown, unknown>;
  } = {},
): {
  orchestrator: AgentThreadOrchestrator;
  thread: AgentThread;
  callTool: jest.Mock;
  toolSet: IToolSet;
} {
  const { toolSet, callTool } = gated;
  const agentThreadInput: AgentThreadConstructorInput = {
    lastUsedModel: null,
    resolveLastUsedModel: null,
    definition: {
      instruction: INSTRUCTION,
      messages: undefined,
      responseFormat: undefined,
      iterationLimit: undefined,
      toolSets: [toolSet],
    },
    resolveModel: () =>
      Promise.resolve({
        model: {
          client: {
            create: jest
              .fn()
              .mockImplementationOnce(() => firstReply())
              .mockImplementation(() => textReplyStream(finalReply)),
            createNonStream: jest.fn(),
          },
          name: TEST_MODEL_NAME,
        },
        autoRouted: false,
        decision: null,
      }),
    threadId: ROOT_ID,
    title: 'orchestration-approval-policy-flow',
    parent: undefined,
    agentInfo: undefined,
    context: undefined,
    currentContextUsage: undefined,
    preComputedCompletion: undefined,
    sandbox: undefined,
    capabilities: undefined,
    capabilityState: undefined,
    tracing: NOOP_AGENT_TRACING,
    logger: makeSilentLogger(),
  };

  const thread = new AgentThread(agentThreadInput);
  const orchestrator = new AgentThreadOrchestrator({
    agentThreads: new Map([[thread.threadId, thread]]),
    createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent in approval policy test')),
    tracing: NOOP_AGENT_TRACING,
    logger: makeSilentLogger(),
    pendingTurnEvents: [],
    mcpServers: mcpServers ?? [],
  });
  return { orchestrator, thread, callTool, toolSet };
}

describe('AgentThreadOrchestrator: Code Mode approval lifecycle & validation', () => {
  const drain = async (gen: AsyncIterable<unknown>): Promise<void> => {
    for await (const _ of gen) {
      void _;
    }
  };

  const makeCodeModeCallRequest = (params: { threadId?: string; toolCallId: string; execId?: string }) => ({
    threadId: params.threadId ?? ROOT_ID,
    toolCallId: params.toolCallId,
    sandboxSourceToolCallId: params.execId ?? WRITE_NOTE_CALL_ID,
    toolCall: {
      id: params.toolCallId,
      type: 'function' as const,
      function: { name: WRITE_NOTE_TOOL_NAME, arguments: JSON.stringify(WRITE_NOTE_ARGUMENTS) },
      tool_info: {
        type: 'mcp' as const,
        server_id: 'notes',
        server_name: POLICY_SERVER_NAME,
        name: WRITE_NOTE_TOOL_NAME,
      },
    },
  });

  const makeStaticThread = (params: { threadId: string; parent?: { thread_id: string; tool_call_id: string } }) =>
    new AgentThread({
      lastUsedModel: null,
      resolveLastUsedModel: null,
      definition: {
        instruction: INSTRUCTION,
        messages: undefined,
        responseFormat: undefined,
        iterationLimit: undefined,
        toolSets: [makeApprovalGatedWriteNoteToolSet().toolSet],
      },
      resolveModel: () =>
        Promise.resolve({
          model: {
            client: {
              create: jest.fn(),
              createNonStream: jest.fn(),
            },
            name: TEST_MODEL_NAME,
          },
          autoRouted: false,
          decision: null,
        }),
      threadId: params.threadId,
      title: params.threadId,
      parent: params.parent,
      agentInfo: params.parent === undefined ? undefined : { type: 'dynamic', name: 'sub', input: 'task' },
      context: undefined,
      currentContextUsage: undefined,
      preComputedCompletion: undefined,
      sandbox: undefined,
      capabilities: undefined,
      capabilityState: undefined,
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
    });

  it('aborting execute immediately releases a parked Code Mode approval with turn_ended instead of hanging', async () => {
    const callTool = jest.fn();
    const unblockedToolSet = new ToolSet({
      source: makeWriteNoteSource(callTool),
      selectors: { ...GATED_WRITE_NOTE_SELECTORS, requireApprovalForTools: [] },
      preload: true,
      approvalPolicies: undefined,
    });
    const thread = new AgentThread({
      lastUsedModel: null,
      resolveLastUsedModel: null,
      definition: {
        instruction: INSTRUCTION,
        messages: undefined,
        responseFormat: undefined,
        iterationLimit: undefined,
        toolSets: [unblockedToolSet],
      },
      resolveModel: () =>
        Promise.resolve({
          model: {
            client: {
              create: jest
                .fn()
                .mockImplementationOnce(() => writeNoteToolCallStream())
                .mockImplementation(() => textReplyStream('done')),
              createNonStream: jest.fn(),
            },
            name: TEST_MODEL_NAME,
          },
          autoRouted: false,
          decision: null,
        }),
      threadId: ROOT_ID,
      title: 'orchestration-codemode-abort',
      parent: undefined,
      agentInfo: undefined,
      context: undefined,
      currentContextUsage: undefined,
      preComputedCompletion: undefined,
      sandbox: undefined,
      capabilities: undefined,
      capabilityState: undefined,
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
    });
    const handle = new CodeModeApprovalBroker({ approvalTimeoutMs: 600_000 });
    const orchestrator = new AgentThreadOrchestrator({
      agentThreads: new Map([[thread.threadId, thread]]),
      createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent')),
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      pendingTurnEvents: [],
      mcpServers: [],
      codeModeApprovalBroker: handle,
    });

    let parkedOutcome: unknown;
    let notifyParked: (() => void) | undefined;
    const callParked = new Promise<void>(resolve => {
      notifyParked = resolve;
    });

    callTool.mockImplementation(async () => {
      const openPromise = handle.open(makeCodeModeCallRequest({ toolCallId: 'call_cm_abort' }));
      notifyParked?.();
      parkedOutcome = await openPromise;
      return toolResultResponse({ text: WRITE_NOTE_RESULT });
    });

    await drain(orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'run script' }]));
    const abortController = new AbortController();
    const execution = driveUntilPauseOrDone(orchestrator.execute({ signal: abortController.signal }));

    await callParked;
    abortController.abort();

    const result = await execution;
    expect(result.kind).toBe('done');
    expect(parkedOutcome).toEqual({
      decision: { status: 'deny', reason: TURN_CLOSED_DENIAL_REASON },
      cause: 'turn_ended',
    });
  });

  it('barge-in user message batch immediately closes a parked Code Mode approval', async () => {
    const rootThread = makeStaticThread({ threadId: ROOT_ID });
    const handle = new CodeModeApprovalBroker({ approvalTimeoutMs: 600_000 });
    const orchestrator = new AgentThreadOrchestrator({
      agentThreads: new Map([[rootThread.threadId, rootThread]]),
      createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent')),
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      pendingTurnEvents: [],
      mcpServers: [],
      codeModeApprovalBroker: handle,
    });

    const parked = handle.open(makeCodeModeCallRequest({ toolCallId: 'call_cm_barge' }));
    await drain(orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'stop and do this instead' }]));

    await expect(parked).resolves.toEqual({
      decision: { status: 'deny', reason: 'Canceled because user sent a new message.' },
      cause: 'turn_ended',
    });
  });

  it('validates thread_id, event type, and batch uniqueness for Code Mode approvals', async () => {
    const rootThread = makeStaticThread({ threadId: ROOT_ID });
    const subThread = makeStaticThread({
      threadId: 'sub_1',
      parent: { thread_id: ROOT_ID, tool_call_id: 'call_sub_1' },
    });
    const handle = new CodeModeApprovalBroker({ approvalTimeoutMs: 90_000 });
    const orchestrator = new AgentThreadOrchestrator({
      agentThreads: new Map([
        [rootThread.threadId, rootThread],
        [subThread.threadId, subThread],
      ]),
      createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent')),
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      pendingTurnEvents: [],
      mcpServers: [],
      codeModeApprovalBroker: handle,
    });
    const parked = handle.open(makeCodeModeCallRequest({ threadId: ROOT_ID, toolCallId: 'call_cm_val' }));

    // 1. Unknown thread_id is rejected even when tool_call_id is owned by the broker.
    await expect(
      drain(
        orchestrator.send([
          {
            type: EventType.USER_TOOL_APPROVAL,
            id: newEventId(),
            created_at: new Date().toISOString(),
            thread_id: 'nonexistent',
            tool_call_id: 'call_cm_val',
            approval: { status: 'allow' },
          },
        ]),
      ),
    ).rejects.toThrow(/unknown thread_id: nonexistent/);

    // 2. Wrong live thread_id is rejected rather than answering another thread's call.
    await expect(
      drain(
        orchestrator.send([
          {
            type: EventType.USER_TOOL_APPROVAL,
            id: newEventId(),
            created_at: new Date().toISOString(),
            thread_id: 'sub_1',
            tool_call_id: 'call_cm_val',
            approval: { status: 'allow' },
          },
        ]),
      ),
    ).rejects.toThrow(/invalid decision: thread sub_1/);

    // 3. user.tool_response targeting a Code Mode approval id is rejected.
    await expect(
      drain(
        orchestrator.send([
          {
            type: EventType.USER_TOOL_RESPONSE,
            id: newEventId(),
            created_at: new Date().toISOString(),
            thread_id: ROOT_ID,
            tool_call_id: 'call_cm_val',
            content: 'wrong event type',
          },
        ]),
      ),
    ).rejects.toThrow(/invalid decision: thread thread_root/);

    // 4. Duplicate user.tool_approval for the same Code Mode call in one batch is rejected.
    await expect(
      drain(
        orchestrator.send([
          {
            type: EventType.USER_TOOL_APPROVAL,
            id: newEventId(),
            created_at: new Date().toISOString(),
            thread_id: ROOT_ID,
            tool_call_id: 'call_cm_val',
            approval: { status: 'allow' },
          },
          {
            type: EventType.USER_TOOL_APPROVAL,
            id: newEventId(),
            created_at: new Date().toISOString(),
            thread_id: ROOT_ID,
            tool_call_id: 'call_cm_val',
            approval: { status: 'deny', reason: 'second' },
          },
        ]),
      ),
    ).rejects.toThrow(/duplicate decision for tool_call_id call_cm_val/);

    // Valid single approval on the originating thread succeeds.
    await drain(
      orchestrator.send([
        {
          type: EventType.USER_TOOL_APPROVAL,
          id: newEventId(),
          created_at: new Date().toISOString(),
          thread_id: ROOT_ID,
          tool_call_id: 'call_cm_val',
          approval: { status: 'allow' },
        },
      ]),
    );
    await expect(parked).resolves.toEqual({ decision: { status: 'allow' }, cause: 'user' });
  });

  it('does not poison pendingTurnEvents when a Code Mode call settles while send() yields for persistence', async () => {
    const rootThread = makeStaticThread({ threadId: ROOT_ID });
    const handle = new CodeModeApprovalBroker({ approvalTimeoutMs: 90_000 });
    const orchestrator = new AgentThreadOrchestrator({
      agentThreads: new Map([[rootThread.threadId, rootThread]]),
      createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent')),
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      pendingTurnEvents: [],
      mcpServers: [],
      codeModeApprovalBroker: handle,
    });

    const first = handle.open(
      makeCodeModeCallRequest({ threadId: ROOT_ID, toolCallId: 'call_cm_race_1', execId: 'exec_race_1' }),
    );
    const sendGen = orchestrator.send([
      {
        type: EventType.USER_TOOL_APPROVAL,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: ROOT_ID,
        tool_call_id: 'call_cm_race_1',
        approval: { status: 'allow' },
      },
    ]);

    // Advance to `yield events` (validation passed, DB write in flight).
    const yielded = await sendGen.next();
    expect(yielded.done).toBe(false);

    // The script exits while DB persistence is in flight, settling `call_cm_race_1`.
    handle.closeExec('exec_race_1');
    await expect(first).resolves.toMatchObject({ cause: 'run_ended' });

    // Finish `send()`. Previously, `resolveCodeModeApproval` returned false and pushed
    // `call_cm_race_1` onto `pendingTurnEvents`, breaking later sends on `ROOT_ID`.
    await expect(sendGen.next()).resolves.toEqual({ value: undefined, done: true });

    // Prove `pendingTurnEvents` was not poisoned: a new Code Mode approval and a policy send both succeed.
    const second = handle.open(
      makeCodeModeCallRequest({ threadId: ROOT_ID, toolCallId: 'call_cm_race_2', execId: 'exec_race_2' }),
    );
    await drain(
      orchestrator.send([
        {
          type: EventType.USER_TOOL_APPROVAL,
          id: newEventId(),
          created_at: new Date().toISOString(),
          thread_id: ROOT_ID,
          tool_call_id: 'call_cm_race_2',
          approval: { status: 'allow' },
        },
      ]),
    );
    await expect(second).resolves.toEqual({ decision: { status: 'allow' }, cause: 'user' });
  });

  it('flushes buffered Code Mode outcome events before turn completion', async () => {
    const callTool = jest.fn();
    const unblockedToolSet = new ToolSet({
      source: makeWriteNoteSource(callTool),
      selectors: { ...GATED_WRITE_NOTE_SELECTORS, requireApprovalForTools: [] },
      preload: true,
      approvalPolicies: undefined,
    });
    const thread = new AgentThread({
      lastUsedModel: null,
      resolveLastUsedModel: null,
      definition: {
        instruction: INSTRUCTION,
        messages: undefined,
        responseFormat: undefined,
        iterationLimit: undefined,
        toolSets: [unblockedToolSet],
      },
      resolveModel: () =>
        Promise.resolve({
          model: {
            client: {
              create: jest
                .fn()
                .mockImplementationOnce(() => writeNoteToolCallStream())
                .mockImplementation(() => textReplyStream('done')),
              createNonStream: jest.fn(),
            },
            name: TEST_MODEL_NAME,
          },
          autoRouted: false,
          decision: null,
        }),
      threadId: ROOT_ID,
      title: 'orchestration-codemode-flush',
      parent: undefined,
      agentInfo: undefined,
      context: undefined,
      currentContextUsage: undefined,
      preComputedCompletion: undefined,
      sandbox: undefined,
      capabilities: undefined,
      capabilityState: undefined,
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
    });
    const handle = new CodeModeApprovalBroker({ approvalTimeoutMs: 90_000 });
    const orchestrator = new AgentThreadOrchestrator({
      agentThreads: new Map([[thread.threadId, thread]]),
      createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent')),
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      pendingTurnEvents: [],
      mcpServers: [],
      codeModeApprovalBroker: handle,
    });

    callTool.mockImplementation(async () => {
      const openPromise = handle.open(makeCodeModeCallRequest({ toolCallId: 'call_cm_flush' }));
      await drain(
        orchestrator.send([
          {
            type: EventType.USER_TOOL_APPROVAL,
            id: newEventId(),
            created_at: new Date().toISOString(),
            thread_id: ROOT_ID,
            tool_call_id: 'call_cm_flush',
            approval: { status: 'allow' },
          },
        ]),
      );
      await openPromise;
      handle.reportOutcome({
        toolCallId: 'call_cm_flush',
        threadId: ROOT_ID,
        content: '{"ok":true}',
      });
      return toolResultResponse({ text: WRITE_NOTE_RESULT });
    });

    await drain(orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'go' }]));
    const finished = await driveUntilPauseOrDone(orchestrator.execute({ signal: new AbortController().signal }));

    expect(finished.kind).toBe('done');
    expect(finished.events).toContainEqual(
      expect.objectContaining({
        type: EventType.TOOL_APPROVAL_REQUIRED,
        thread_id: ROOT_ID,
        sandbox_source_tool_call_id: WRITE_NOTE_CALL_ID,
      }),
    );
    expect(finished.events).toContainEqual(
      expect.objectContaining({
        type: EventType.TOOL_RESPONSE,
        thread_id: ROOT_ID,
        tool_call_id: 'call_cm_flush',
        content: '{"ok":true}',
      }),
    );
  });
});
