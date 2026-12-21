import { EventType, type ToolResponseEvent } from '../../../src/core/events/schema';
import type { ILLM } from '../../../src/core/llm/ILLM';
import type {
  ExtendedChatCompletionChunk,
  LLMToolMessage,
  RawAssistantMessageWithUsage,
} from '../../../src/core/llm/LLMTypes';
import { getEmptyUsage } from '../../../src/core/llm/LLMTypes';
import { toolResultResponse } from '../../../src/core/mcp/IMCPServer';
import { AgentThread } from '../../../src/core/runtime/AgentThread';
import { InternalEventType } from '../../../src/core/runtime/AgentThread.types';
import { isLLMContextMessage } from '../../../src/core/runtime/contextUtils';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { makeMockIMCPServer, makeSilentLogger, TEST_MODEL_NAME } from '../harnessMocks';

const silentLogger = makeSilentLogger();

// eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
async function* execToolStream(): AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown> {
  yield {
    id: 'chunk-1',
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
              id: 'call-exec',
              type: 'function',
              function: { name: 'exec', arguments: '{"command":"pwd"}' },
            },
          ],
        },
        finish_reason: 'tool_calls',
      },
    ],
  };

  return {
    output: {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: 'call-exec',
          type: 'function',
          function: { name: 'exec', arguments: '{"command":"pwd"}' },
        },
      ],
    },
    usage: getEmptyUsage(),
    finish_reason: 'tool_calls',
  };
}

// eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
async function* finalAnswerStream(): AsyncGenerator<
  ExtendedChatCompletionChunk,
  RawAssistantMessageWithUsage,
  unknown
> {
  yield {
    id: 'chunk-2',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test-model',
    choices: [{ index: 0, delta: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }],
  };

  return {
    output: { role: 'assistant', content: 'done' },
    usage: getEmptyUsage(),
    finish_reason: 'stop',
  };
}

describe('AgentThread tool.response timing', () => {
  it('persists started_at and exec_duration_ms on tool.response and keeps them out of model context', async () => {
    const toolSet = makeMockIMCPServer({
      name: 'sandbox',
      preload: true,
      tools: [{ name: 'exec', description: 'Run a command', inputSchema: { type: 'object' }, preload: true }],
    });
    toolSet.toolCallInfo = jest.fn(() =>
      Promise.resolve({
        type: 'trueforge-system',
        mcp_server_id: 'sandbox',
        mcp_server_name: 'sandbox',
        original_tool_name: 'exec',
      }),
    );
    toolSet.callTool = jest.fn(() =>
      Promise.resolve({
        ...toolResultResponse({ text: '{"success":true}' }),
        execDurationMs: 3200,
      }),
    );

    const modelClient: ILLM = {
      create: jest
        .fn()
        .mockImplementationOnce(() => execToolStream())
        .mockImplementation(() => finalAnswerStream()),
      createNonStream: jest.fn(),
    };

    const thread = new AgentThread({
      lastUsedModel: null,
      resolveLastUsedModel: null,
      threadId: 'main',
      title: 'Main',
      tracing: NOOP_AGENT_TRACING,
      logger: silentLogger,
      definition: {
        instruction: 'test',
        toolSets: [toolSet],
      },
      resolveModel: () =>
        Promise.resolve({
          model: {
            client: modelClient,
            name: TEST_MODEL_NAME,
          },
          autoRouted: false,
          decision: null,
        }),
      context: [{ role: 'user', content: 'hi' }],
    });

    const toolResponses: ToolResponseEvent[] = [];
    const contextToolMessages: LLMToolMessage[] = [];
    for await (const event of thread.execute({ signal: new AbortController().signal })) {
      if (event.type === EventType.TOOL_RESPONSE) {
        toolResponses.push(event);
      }
      if (event.type === InternalEventType.AGENT_CONTEXT_APPEND) {
        for (const message of event.context) {
          if (isLLMContextMessage(message) && message.role === 'tool') {
            contextToolMessages.push(message);
          }
        }
      }
    }

    expect(toolResponses).toHaveLength(1);
    const response = toolResponses[0];
    expect(response).toBeDefined();
    if (response === undefined) {
      throw new Error('expected tool.response');
    }
    expect(response.started_at).toEqual(expect.any(String));
    expect(Number.isFinite(Date.parse(response.started_at ?? ''))).toBe(true);
    expect(response.exec_duration_ms).toBe(3200);
    expect(response.content).toBe('{"success":true}');
    expect(response.content).not.toContain('started_at');
    expect(response.content).not.toContain('exec_duration_ms');

    expect(contextToolMessages.length).toBeGreaterThan(0);
    for (const message of contextToolMessages) {
      expect(message).not.toHaveProperty('started_at');
      expect(message).not.toHaveProperty('exec_duration_ms');
      expect(message.content).toBe('{"success":true}');
    }
  });
});
