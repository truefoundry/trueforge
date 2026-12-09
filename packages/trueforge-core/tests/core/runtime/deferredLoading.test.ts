import type { AgentCapability } from '../../../src/core/capabilities/AgentCapability';
import { currentDateTime } from '../../../src/core/capabilities/builtins/CurrentDateTime';
import { EventType, type ModelMessageDeltaEvent, type ModelMessageEvent } from '../../../src/core/events/schema';
import { InstructionBuilder } from '../../../src/core/InstructionBuilder';
import type { LLMCreateParamsStreaming } from '../../../src/core/llm/ILLM';
import {
  getEmptyUsage,
  type ExtendedChatCompletionChunk,
  type RawAssistantMessageWithUsage,
} from '../../../src/core/llm/LLMTypes';
import { isCallToolResponseResult, TRUEFORGE_MCP_ID, type IToolSet } from '../../../src/core/mcp/IMCPServer';
import { AgentThread } from '../../../src/core/runtime/AgentThread';
import { InternalEventType } from '../../../src/core/runtime/AgentThread.types';
import {
  CALL_TOOL_NAME,
  DeferredTool,
  GET_TOOL_INFO_NAME,
  GET_TOOL_OUTPUT_SCHEMA_NAME,
  LIST_TOOLS_NAME,
} from '../../../src/core/runtime/DeferredTool';
import type { HarnessSandbox } from '../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { textReplyStream } from '../../orchestration/helpers/helpers';
import '../harnessMocks';
import {
  makeMockIMCPServer,
  makeSilentLogger,
  makeStubPublicSandbox,
  OBJECT_INPUT_SCHEMA,
  TEST_MODEL_NAME,
} from '../harnessMocks';

const DEFERRED_TOOLS_INSTRUCTION = 'deferred-tools-instructions';

const silentLogger = makeSilentLogger();

// eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture yields stream chunks.
async function* deferredToolCallStream({
  argumentsOnFinishChunk,
  includeFinishChunk = true,
}: {
  argumentsOnFinishChunk: boolean;
  includeFinishChunk?: boolean;
}): AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown> {
  const arguments_ = JSON.stringify({ mcp_server: 'lazy-server', tool_name: 'actual_tool', input: { value: 1 } });
  // Splitting mid-object leaves neither half parseable on its own.
  const firstChunkLength = argumentsOnFinishChunk ? arguments_.indexOf('"tool_name"') : arguments_.length;
  const finishChunkArguments = arguments_.slice(firstChunkLength);
  yield {
    id: 'chunk-deferred-tool',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test-model',
    choices: [
      {
        index: 0,
        delta: {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call-deferred',
              type: 'function',
              function: { name: CALL_TOOL_NAME, arguments: arguments_.slice(0, firstChunkLength) },
            },
          ],
        },
        finish_reason: null,
      },
    ],
  };
  if (includeFinishChunk) {
    yield {
      id: 'chunk-finish',
      object: 'chat.completion.chunk',
      created: 0,
      model: 'test-model',
      choices: [
        {
          index: 0,
          delta:
            finishChunkArguments.length > 0
              ? { tool_calls: [{ index: 0, function: { arguments: finishChunkArguments } }] }
              : {},
          finish_reason: 'tool_calls',
        },
      ],
      usage: getEmptyUsage(),
    };
  }
  return {
    output: {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: 'call-deferred',
          type: 'function',
          function: { name: CALL_TOOL_NAME, arguments: arguments_ },
        },
      ],
    },
    usage: getEmptyUsage(),
    finish_reason: 'tool_calls',
  };
}

function deferredInstructionText(servers: IToolSet[]): string {
  const builder = InstructionBuilder.createSystemPrompt('test');
  const capabilities = builder.beginSection('agent-capabilities');
  new DeferredTool(servers, { tracing: NOOP_AGENT_TRACING, logger: silentLogger }).buildInstruction(capabilities);
  return builder.build();
}

describe('DeferredTool deferred loading behavior', () => {
  it('includes preload:false servers in deferred-tools instructions', () => {
    const text = deferredInstructionText([
      makeMockIMCPServer({ name: 'eager-server', preload: true }),
      makeMockIMCPServer({ name: 'lazy-server', preload: false }),
    ]);
    expect(text).toContain(`<${DEFERRED_TOOLS_INSTRUCTION}>`);
    expect(text).toContain('lazy-server');
    expect(text).not.toContain('eager-server');
  });

  it('omits deferred-tools instructions when every server is preload:true', () => {
    const text = deferredInstructionText([makeMockIMCPServer({ name: 'all-eager', preload: true })]);
    expect(text).not.toContain(`<${DEFERRED_TOOLS_INSTRUCTION}>`);
  });

  it('labels the built-in remote MCP as a system tool without listing its tools', async () => {
    const server = makeMockIMCPServer({
      id: TRUEFORGE_MCP_ID,
      name: 'trueforge',
      preload: false,
      serverClass: 'remote',
    });
    const deferred = new DeferredTool([server], { tracing: NOOP_AGENT_TRACING, logger: silentLogger });
    jest.mocked(server.toolCallInfo).mockResolvedValue({
      type: 'truefoundry-system',
      mcp_server_id: TRUEFORGE_MCP_ID,
      mcp_server_name: 'trueforge',
      original_tool_name: 'update_current_session',
    });

    await expect(
      deferred.displayToolInfo({ mcp_server: TRUEFORGE_MCP_ID, tool_name: 'update_current_session' }),
    ).resolves.toEqual({
      type: 'truefoundry-system',
      name: 'update_current_session',
      server_name: 'trueforge',
    });
    expect(server.toolCallInfo).toHaveBeenCalledWith({
      name: 'update_current_session',
      arguments: {},
    });
    expect(server.listTools).not.toHaveBeenCalled();
  });

  it('lists preload:false servers even when hasPreloadedTools is true (selective preload)', () => {
    const text = deferredInstructionText([
      makeMockIMCPServer({
        name: 'partial-preload-server',
        preload: false,
        hasPreloadedTools: true,
        preloadTools: ['tool_a'],
      }),
    ]);
    expect(text).toContain('partial-preload-server');
  });

  it('lists preload:false with no preloads and omits preload:true', () => {
    const text = deferredInstructionText([
      makeMockIMCPServer({ name: 'lazy-empty', preload: false, hasPreloadedTools: false }),
      makeMockIMCPServer({ name: 'eager', preload: true, hasPreloadedTools: true }),
    ]);
    expect(text).toContain('lazy-empty');
    expect(text).not.toContain('eager');
  });

  it('routes list_tools to the system vs user tool set by their distinct ids', async () => {
    const deferred = new DeferredTool(
      [
        makeMockIMCPServer({
          name: 'shared',
          id: 'built-in.shared',
          preload: false,
          tools: [{ name: 'system_tool', description: 'System', inputSchema: OBJECT_INPUT_SCHEMA, preload: false }],
        }),
        makeMockIMCPServer({
          name: 'shared',
          id: 'shared',
          preload: false,
          tools: [{ name: 'user_tool', description: 'User', inputSchema: OBJECT_INPUT_SCHEMA, preload: false }],
        }),
      ],
      { tracing: NOOP_AGENT_TRACING, logger: silentLogger },
    );

    const systemList = await deferred.callTool({ name: LIST_TOOLS_NAME, arguments: { mcp_server: 'built-in.shared' } });
    const userList = await deferred.callTool({ name: LIST_TOOLS_NAME, arguments: { mcp_server: 'shared' } });

    expect(isCallToolResponseResult(systemList)).toBe(true);
    expect(isCallToolResponseResult(userList)).toBe(true);
    if (!isCallToolResponseResult(systemList) || !isCallToolResponseResult(userList)) {
      return;
    }
    expect(systemList.result.content[0]).toEqual({ type: 'text', text: 'built-in.shared:\n  system_tool' });
    expect(userList.result.content[0]).toEqual({ type: 'text', text: 'shared:\n  user_tool' });
  });
});

const META_TOOL_NAMES = [LIST_TOOLS_NAME, GET_TOOL_INFO_NAME, GET_TOOL_OUTPUT_SCHEMA_NAME, CALL_TOOL_NAME];

/** Names of the tools the thread sends to the model on its first call. */
async function toolNamesSentToModel(input: {
  capabilities?: readonly AgentCapability[];
  toolSets?: IToolSet[];
  sandbox?: HarnessSandbox;
}): Promise<string[]> {
  const create = jest.fn().mockImplementation(() => textReplyStream('ok'));
  const thread = new AgentThread({
    lastUsedModel: null,
    resolveLastUsedModel: null,
    threadId: 'main',
    title: 'Main',
    tracing: NOOP_AGENT_TRACING,
    logger: silentLogger,
    ...(input.capabilities ? { capabilities: input.capabilities } : {}),
    definition: {
      toolSets: input.toolSets ?? [],
    },
    resolveModel: () =>
      Promise.resolve({
        model: {
          client: { create, createNonStream: jest.fn() },
          name: TEST_MODEL_NAME,
        },
        autoRouted: false,
        decision: null,
      }),
    context: [{ role: 'user', content: 'hi' }],
    ...(input.sandbox ? { sandbox: input.sandbox } : {}),
  });
  for await (const event of thread.execute({ signal: new AbortController().signal })) {
    void event;
  }
  const body = create.mock.calls[0]?.[0] as LLMCreateParamsStreaming | undefined;
  return (body?.tools ?? []).flatMap(tool => (tool.type === 'function' ? [tool.function.name] : []));
}

describe('AgentThread deferred meta tools', () => {
  it.each([
    { servers: 'every server preload:true', preloads: [true], sandbox: false, expected: false },
    { servers: 'a preload:false server', preloads: [false], sandbox: false, expected: true },
    { servers: 'preload:true and preload:false servers', preloads: [true, false], sandbox: false, expected: true },
    { servers: 'every server preload:true, with a sandbox', preloads: [true], sandbox: true, expected: true },
    { servers: 'no servers', preloads: [], sandbox: false, expected: false },
  ])('offers them for $servers: $expected', async ({ preloads, sandbox, expected }) => {
    const toolSets = preloads.map((preload, i) => makeMockIMCPServer({ name: `server-${i}`, preload }));
    const names = await toolNamesSentToModel({
      toolSets,
      ...(sandbox ? { sandbox: makeStubPublicSandbox() } : {}),
    });
    for (const metaTool of META_TOOL_NAMES) {
      expect(names.includes(metaTool)).toBe(expected);
    }
  });

  it('still offers the preloaded tools when the meta tools are left out', async () => {
    const names = await toolNamesSentToModel({
      toolSets: [makeMockIMCPServer({ name: 'eager', preload: true })],
    });
    expect(names).toContain('tool_a');
  });

  it('offers them when a system toolset is not preloaded', async () => {
    const names = await toolNamesSentToModel({
      capabilities: [
        currentDateTime({ tracing: NOOP_AGENT_TRACING }),
        { systemToolSets: [makeMockIMCPServer({ name: 'trueforge:mcp', preload: false })] },
      ],
    });

    expect(names).toEqual(expect.arrayContaining(META_TOOL_NAMES));
    expect(names).toContain('get_current_datetime');
  });

  it('does not offer them for a sandbox with only preloaded builtins and no user MCP', async () => {
    const names = await toolNamesSentToModel({
      capabilities: [currentDateTime({ tracing: NOOP_AGENT_TRACING })],
      sandbox: makeStubPublicSandbox(),
    });

    expect(names).toContain('get_current_datetime');
    for (const metaTool of META_TOOL_NAMES) {
      expect(names.includes(metaTool)).toBe(false);
    }
  });

  /** A thread whose model calls `actual_tool` on the deferred `lazy-server` through `call_tool`. */
  function deferredCallThread(
    toolCallInfo: IToolSet['toolCallInfo'],
    {
      argumentsOnFinishChunk,
      includeFinishChunk = true,
    }: { argumentsOnFinishChunk: boolean; includeFinishChunk?: boolean } = { argumentsOnFinishChunk: false },
  ): AgentThread {
    const server = makeMockIMCPServer({
      name: 'lazy-server',
      preload: false,
      serverClass: 'remote',
      tools: [{ name: 'actual_tool', description: 'Actual tool', inputSchema: OBJECT_INPUT_SCHEMA, preload: false }],
    });
    server.toolCallInfo = toolCallInfo;
    const create = jest.fn(() => deferredToolCallStream({ argumentsOnFinishChunk, includeFinishChunk }));
    return new AgentThread({
      lastUsedModel: null,
      threadId: 'main',
      title: 'Main',
      tracing: NOOP_AGENT_TRACING,
      logger: silentLogger,
      definition: { toolSets: [server] },
      resolveModel: () =>
        Promise.resolve({
          model: { client: { create, createNonStream: jest.fn() }, name: TEST_MODEL_NAME },
          autoRouted: false,
          decision: null,
        }),
      context: [{ role: 'user', content: 'hi' }],
    });
  }

  const actualToolCallInfo: IToolSet['toolCallInfo'] = () =>
    Promise.resolve({
      type: 'mcp',
      mcp_server_id: 'lazy-server',
      mcp_server_name: 'lazy-server',
      original_tool_name: 'actual_tool',
      is_approval_required: false,
      is_client_side: false,
    });

  it('emits resolved tool info on the finish delta of a deferred tool call', async () => {
    const toolCallInfo = jest.fn(actualToolCallInfo);
    const thread = deferredCallThread(toolCallInfo);
    const modelDeltas: ModelMessageDeltaEvent[] = [];
    let modelMessageId: string | undefined;
    let finalModelMessage: ModelMessageEvent | undefined;
    for await (const event of thread.execute({ signal: new AbortController().signal })) {
      if (event.type === EventType.MODEL_MESSAGE) {
        modelMessageId = event.id;
      } else if (event.type === EventType.MODEL_MESSAGE_DELTA) {
        modelDeltas.push(event);
      } else if (event.type === InternalEventType.AGENT_CONTEXT_APPEND) {
        finalModelMessage = event.output.find(
          (output): output is ModelMessageEvent =>
            output.type === EventType.MODEL_MESSAGE && output.id === modelMessageId,
        );
        if (finalModelMessage !== undefined) {
          break;
        }
      }
    }

    expect(modelDeltas).toHaveLength(2);
    expect(modelDeltas[0]?.finish_reason).toBeUndefined();
    expect(modelDeltas[0]?.tool_calls).toMatchObject([
      {
        index: 0,
        id: 'call-deferred',
        function: { name: CALL_TOOL_NAME },
      },
    ]);
    const finalDelta = modelDeltas[modelDeltas.length - 1];
    expect(finalDelta).toMatchObject({
      finish_reason: 'tool_calls',
      tool_calls: [
        {
          index: 0,
          id: 'call-deferred',
          tool_info: {
            type: 'mcp',
            server_id: 'lazy-server',
            server_name: 'lazy-server',
            name: 'actual_tool',
          },
        },
      ],
    });
    expect(finalDelta?.tool_calls).toHaveLength(1);
    expect(finalModelMessage?.tool_calls).toMatchObject([
      {
        tool_info: {
          type: 'mcp',
          server_id: 'lazy-server',
          server_name: 'lazy-server',
          name: 'actual_tool',
        },
      },
    ]);
    expect(toolCallInfo).toHaveBeenCalledTimes(1);
  });

  it('emits a finish delta with resolved tool info when only the stream result has a finish reason', async () => {
    const thread = deferredCallThread(actualToolCallInfo, {
      argumentsOnFinishChunk: false,
      includeFinishChunk: false,
    });
    const modelDeltas: ModelMessageDeltaEvent[] = [];

    for await (const event of thread.execute({ signal: new AbortController().signal })) {
      if (event.type === EventType.MODEL_MESSAGE_DELTA) {
        modelDeltas.push(event);
      } else if (event.type === InternalEventType.AGENT_CONTEXT_APPEND) {
        break;
      }
    }

    expect(modelDeltas).toHaveLength(2);
    expect(modelDeltas[0]?.finish_reason).toBeUndefined();
    expect(modelDeltas[0]?.created_at).toBeDefined();
    expect(modelDeltas[1]).not.toHaveProperty('created_at');
    expect(modelDeltas[1]).toMatchObject({
      finish_reason: 'tool_calls',
      tool_calls: [
        {
          index: 0,
          id: 'call-deferred',
          tool_info: {
            type: 'mcp',
            server_id: 'lazy-server',
            server_name: 'lazy-server',
            name: 'actual_tool',
          },
        },
      ],
    });
  });

  it('skips deferred tool enrichment when cancelled during the synthetic finish delta', async () => {
    const toolCallInfo = jest.fn(actualToolCallInfo);
    const thread = deferredCallThread(toolCallInfo, {
      argumentsOnFinishChunk: false,
      includeFinishChunk: false,
    });
    const controller = new AbortController();

    for await (const event of thread.execute({ signal: controller.signal })) {
      if (event.type === EventType.MODEL_MESSAGE_DELTA && event.finish_reason === 'tool_calls') {
        controller.abort();
      } else if (event.type === InternalEventType.AGENT_CONTEXT_APPEND) {
        break;
      }
    }

    expect(controller.signal.aborted).toBe(true);
    expect(toolCallInfo).not.toHaveBeenCalled();
  });

  it('does not relabel a direct call_tool that claimed the name before the deferred wrapper', async () => {
    const direct = makeMockIMCPServer({
      name: 'built-in',
      preload: true,
      tools: [{ name: CALL_TOOL_NAME, description: 'Direct tool', inputSchema: OBJECT_INPUT_SCHEMA, preload: true }],
    });
    direct.toolCallInfo = () =>
      Promise.resolve({
        type: 'truefoundry-system',
        mcp_server_id: 'built-in',
        mcp_server_name: 'built-in',
        original_tool_name: CALL_TOOL_NAME,
        is_approval_required: false,
      });
    const lazy = makeMockIMCPServer({
      name: 'lazy-server',
      preload: false,
      serverClass: 'remote',
      tools: [{ name: 'actual_tool', description: 'Actual tool', inputSchema: OBJECT_INPUT_SCHEMA, preload: false }],
    });
    const create = jest.fn(() => deferredToolCallStream({ argumentsOnFinishChunk: false }));
    const thread = new AgentThread({
      lastUsedModel: null,
      threadId: 'main',
      title: 'Main',
      tracing: NOOP_AGENT_TRACING,
      logger: silentLogger,
      capabilities: [{ systemToolSets: [direct] }],
      definition: { toolSets: [lazy] },
      resolveModel: () =>
        Promise.resolve({
          model: { client: { create, createNonStream: jest.fn() }, name: TEST_MODEL_NAME },
          autoRouted: false,
          decision: null,
        }),
      context: [{ role: 'user', content: 'hi' }],
    });

    const modelDeltas: ModelMessageDeltaEvent[] = [];
    for await (const event of thread.execute({ signal: new AbortController().signal })) {
      if (event.type === EventType.MODEL_MESSAGE_DELTA) {
        modelDeltas.push(event);
      } else if (event.type === InternalEventType.AGENT_CONTEXT_APPEND) {
        break;
      }
    }

    expect(modelDeltas[0]?.tool_calls?.[0]?.tool_info).toEqual({
      type: 'truefoundry-system',
      name: CALL_TOOL_NAME,
      server_name: 'built-in',
    });
    const finishDelta = modelDeltas[modelDeltas.length - 1];
    expect(finishDelta?.finish_reason).toBe('tool_calls');
    expect(finishDelta?.tool_calls?.some(toolCall => toolCall.tool_info?.name === 'actual_tool')).toBeFalsy();
  });

  it('keeps arguments that arrive with the finish reason and still resolves the call', async () => {
    const thread = deferredCallThread(actualToolCallInfo, { argumentsOnFinishChunk: true });
    let finishDelta: ModelMessageDeltaEvent | undefined;
    for await (const event of thread.execute({ signal: new AbortController().signal })) {
      if (event.type === EventType.MODEL_MESSAGE_DELTA && event.finish_reason != null) {
        finishDelta = event;
        break;
      }
    }

    expect(finishDelta?.tool_calls).toHaveLength(2);
    expect(finishDelta?.tool_calls?.[0]?.function?.arguments).toBe('"tool_name":"actual_tool","input":{"value":1}}');
    expect(finishDelta?.tool_calls?.[1]).toEqual({
      index: 0,
      id: 'call-deferred',
      tool_info: { type: 'mcp', server_id: 'lazy-server', server_name: 'lazy-server', name: 'actual_tool' },
    });
  });

  it('still sends the finish delta when the real tool lookup fails', async () => {
    const thread = deferredCallThread(() => Promise.reject(new Error('lookup failed')));
    const modelDeltas: ModelMessageDeltaEvent[] = [];
    let threadFailed = false;
    for await (const event of thread.execute({ signal: new AbortController().signal })) {
      if (event.type === EventType.MODEL_MESSAGE_DELTA) {
        modelDeltas.push(event);
      } else if (event.type === InternalEventType.AGENT_DONE) {
        threadFailed = event.status === 'error';
      }
    }

    expect(modelDeltas[modelDeltas.length - 1]?.finish_reason).toBe('tool_calls');
    expect(threadFailed).toBe(true);
  });
});
