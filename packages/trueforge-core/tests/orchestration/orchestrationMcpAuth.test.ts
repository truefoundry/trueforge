import { EventType, newEventId } from '../../src/core/events/schema';
import { getEmptyUsage } from '../../src/core/llm/LLMTypes';
import type { IToolSet } from '../../src/core/mcp/IMCPServer';
import { AgentThread } from '../../src/core/runtime/AgentThread';
import { InternalEventType, type AgentThreadConstructorInput } from '../../src/core/runtime/AgentThread.types';
import { AgentThreadOrchestrator } from '../../src/core/runtime/AgentThreadOrchestrator';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import { withTimeout } from '../../src/core/util/promiseUtils';
import { makeSilentLogger, TEST_MODEL_NAME } from '../core/harnessMocks';
import { textReplyStream, threadModelClient } from './helpers/helpers';

// eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
async function* parallelQueryLogsStream() {
  const toolCalls = [
    { id: 'call-1', type: 'function' as const, function: { name: 'query_logs', arguments: '{}' } },
    { id: 'call-2', type: 'function' as const, function: { name: 'query_logs', arguments: '{}' } },
    { id: 'call-3', type: 'function' as const, function: { name: 'query_logs', arguments: '{}' } },
  ];
  yield {
    id: 'chunk-parallel-oodle',
    object: 'chat.completion.chunk' as const,
    created: 0,
    model: TEST_MODEL_NAME,
    choices: [
      {
        index: 0,
        delta: {
          role: 'assistant' as const,
          tool_calls: toolCalls.map((toolCall, index) => ({ ...toolCall, index })),
        },
        finish_reason: 'tool_calls' as const,
      },
    ],
  };
  return {
    output: {
      role: 'assistant' as const,
      content: null,
      tool_calls: toolCalls,
    },
    usage: getEmptyUsage(),
    finish_reason: 'tool_calls' as const,
  };
}

function makeAuthBlockedThread(threadId: string): AgentThread {
  const authToolSet: IToolSet = {
    id: `oauth-${threadId}`,
    name: `oauth-${threadId}`,
    serverClass: 'local',
    preload: true,
    hasPreloadedTools: true,
    listTools: jest
      .fn()
      .mockResolvedValueOnce({
        authRequired: {
          servers: [{ id: `oauth-${threadId}`, name: `oauth-${threadId}`, auth_url: 'https://auth.example' }],
        },
      })
      .mockResolvedValue({ result: { tools: [] }, newConnectionInfo: undefined }),
    callTool: jest.fn(),
    toolCallInfo: jest.fn(),
    identifyToolCall: jest.fn(),
    setApprovalPolicy: jest.fn(),
    getApprovalPolicies: jest.fn(() => ({})),
    supportsApprovals: false,
    hasApplicableApprovalPolicy: jest.fn(() => false),
  };
  const input: AgentThreadConstructorInput = {
    lastUsedModel: null,
    resolveLastUsedModel: null,
    definition: {
      instruction: undefined,
      messages: [{ role: 'user', content: 'continue' }],
      responseFormat: undefined,
      iterationLimit: undefined,
      toolSets: undefined,
    },
    resolveModel: () =>
      Promise.resolve({
        model: {
          client: {
            create: jest.fn(() => textReplyStream(`${threadId} done`)),
            createNonStream: jest.fn(),
          },
          name: TEST_MODEL_NAME,
        },
        autoRouted: false,
        decision: null,
      }),
    threadId,
    title: threadId,
    parent: undefined,
    agentInfo: undefined,
    context: undefined,
    currentContextUsage: undefined,
    preComputedCompletion: undefined,
    sandbox: undefined,
    capabilities: [{ systemToolSets: [authToolSet] }],
    capabilityState: undefined,
    tracing: NOOP_AGENT_TRACING,
    logger: makeSilentLogger(),
  };
  return new AgentThread(input);
}

describe('orchestration: MCP auth continuation', () => {
  it('clears every blocked thread and emits one continue per submitted event', async () => {
    const first = makeAuthBlockedThread('first');
    const second = makeAuthBlockedThread('second');
    const orchestrator = new AgentThreadOrchestrator({
      agentThreads: new Map([
        [first.threadId, first],
        [second.threadId, second],
      ]),
      createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent')),
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      pendingTurnEvents: [],
      mcpServers: [],
    });
    const iterator = orchestrator.execute({ signal: new AbortController().signal });

    const initialEvents = [];
    let paused = await withTimeout(iterator.next(), 1_000, 'initial MCP-auth event');
    while (
      !paused.done &&
      !(paused.value.type === InternalEventType.TURN_STATE && paused.value.transition.status === 'paused')
    ) {
      initialEvents.push(paused.value);
      paused = await withTimeout(iterator.next(), 1_000, 'initial MCP-auth pause');
    }
    expect(initialEvents.filter(event => event.type === InternalEventType.MCP_AUTH_REQUIRED)).toHaveLength(2);
    expect(paused.done).toBe(false);

    const waiting = iterator.next();
    const submitted = [
      { type: EventType.USER_MCP_AUTH_CONTINUE, id: newEventId(), created_at: new Date().toISOString() },
      { type: EventType.USER_MCP_AUTH_CONTINUE, id: newEventId(), created_at: new Date().toISOString() },
    ] as const;
    for await (const _accepted of orchestrator.send([...submitted])) {
      void _accepted;
    }
    orchestrator.wake();

    const emitted = [];
    let step = await withTimeout(waiting, 1_000, 'first MCP auth continue');
    while (!step.done && step.value.type === InternalEventType.MCP_AUTH_CONTINUE) {
      emitted.push(step.value);
      step = await withTimeout(iterator.next(), 1_000, 'next MCP auth continue');
    }

    expect(emitted).toHaveLength(submitted.length);
    expect(emitted.map(event => event.event.id)).toEqual(submitted.map(event => event.id));
    // First continue clears every auth-waiting thread; the second finds none left.
    expect(emitted[0]?.thread_ids).toEqual(['first', 'second']);
    expect(emitted[1]?.thread_ids).toEqual([]);
    expect(first.toSnapshot().pending_mcp_auth).toBe(false);
    expect(second.toSnapshot().pending_mcp_auth).toBe(false);
    expect(step).toMatchObject({
      done: false,
      value: { type: InternalEventType.TURN_STATE, transition: { status: 'running' } },
    });

    while (!step.done) {
      step = await withTimeout(iterator.next(), 1_000, 'MCP-auth resumed completion');
    }
    expect(threadModelClient(first).create).toHaveBeenCalledTimes(1);
    expect(threadModelClient(second).create).toHaveBeenCalledTimes(1);
  });

  it('deduplicates repeated MCP servers when parallel tool calls require auth on the same server', async () => {
    const oodleServer = {
      id: 'oodle-mcp',
      name: 'oodle-mcp',
      auth_url: 'https://auth.example/oodle-mcp',
    };
    const oodleToolSet: IToolSet = {
      id: 'oodle-mcp',
      name: 'oodle-mcp',
      serverClass: 'remote',
      preload: true,
      hasPreloadedTools: true,
      listTools: jest.fn().mockResolvedValue({
        result: {
          tools: [
            {
              name: 'query_logs',
              description: 'Query logs',
              inputSchema: { type: 'object', properties: {} },
              preload: true,
            },
          ],
        },
        newConnectionInfo: undefined,
      }),
      callTool: jest.fn().mockResolvedValue({
        authRequired: { servers: [oodleServer] },
      }),
      toolCallInfo: jest.fn().mockResolvedValue({
        mcp_server_id: 'oodle-mcp',
        mcp_server_name: 'oodle-mcp',
        original_tool_name: 'query_logs',
        is_approval_required: false,
        is_deferred: false,
      }),
      identifyToolCall: jest.fn(),
      setApprovalPolicy: jest.fn(),
      getApprovalPolicies: jest.fn(() => ({})),
      supportsApprovals: false,
      hasApplicableApprovalPolicy: jest.fn(() => false),
    };

    const thread = new AgentThread({
      lastUsedModel: null,
      resolveLastUsedModel: null,
      definition: {
        instruction: undefined,
        messages: [{ role: 'user', content: 'run three queries' }],
        responseFormat: undefined,
        iterationLimit: undefined,
        toolSets: [oodleToolSet],
      },
      resolveModel: () =>
        Promise.resolve({
          model: {
            client: {
              create: jest.fn(() => parallelQueryLogsStream()),
              createNonStream: jest.fn(),
            },
            name: TEST_MODEL_NAME,
          },
          autoRouted: false,
          decision: null,
        }),
      threadId: 'main',
      title: 'main',
      parent: undefined,
      agentInfo: undefined,
      context: undefined,
      currentContextUsage: undefined,
      preComputedCompletion: undefined,
      sandbox: undefined,
      capabilities: [],
      capabilityState: undefined,
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
    });

    const events = [];
    for await (const event of thread.execute()) {
      events.push(event);
    }

    const authEvents = events.filter(event => event.type === InternalEventType.MCP_AUTH_REQUIRED);
    expect(authEvents).toHaveLength(1);
    expect(authEvents[0]?.mcp_servers).toEqual([oodleServer]);
  });
});
