import type { AgentDefinition, CreateDynamicSubAgentThread } from '../../src/core';
import { dynamicSubAgents } from '../../src/core/capabilities/builtins/DynamicSubAgents';
import { EventType } from '../../src/core/events/schema';
import type { ILLM } from '../../src/core/llm/ILLM';
import { AgentThread } from '../../src/core/runtime/AgentThread';
import { InternalEventType, type AgentThreadConstructorInput } from '../../src/core/runtime/AgentThread.types';
import {
  AgentThreadOrchestrator,
  type AgentThreadOrchestratorInput,
} from '../../src/core/runtime/AgentThreadOrchestrator';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger, TEST_MODEL_NAME } from '../core/harnessMocks';
import {
  createSubAgentStream,
  driveUntilPauseOrDone,
  llmCreateInputs,
  textReplyStream,
  threadModelClient,
} from './helpers/helpers';

const ROOT_ID = 'thread_root';
const TOOL_CALL_ID = 'call-sub';
const CHILD_REPLY = 'hello from the child';
const ROOT_FINAL = 'How are you?';
const INSTRUCTION = 'You are running in a test setup.';
const CHILD_TASK = 'do the delegated task';
/** Resolved by the subagent thread itself, not the parent's request, as when the subagent's model is routed. */
const CHILD_MODEL = 'provider/child-model';

const CREATE_SUB_AGENT_ARGS = JSON.stringify({ name: 'worker', input: CHILD_TASK });

/** Root delegates via create_sub_agent; child result returns to parent; root finishes. */
const EXPECTED_EVENTS = [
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
            id: TOOL_CALL_ID,
            type: 'function',
            function: { name: 'create_sub_agent', arguments: CREATE_SUB_AGENT_ARGS },
          },
        ],
      },
    ],
  },
  {
    type: EventType.THREAD_CREATED,
    title: 'worker',
    agent_info: { name: 'worker' },
    parent: { thread_id: ROOT_ID, tool_call_id: TOOL_CALL_ID },
  },
  { type: EventType.THREAD_SWITCH_MODEL, model: { name: CHILD_MODEL, params: { reasoning_effort: 'low' } } },
  { type: EventType.MODEL_MESSAGE, thread_id: expect.any(String) },
  { type: EventType.MODEL_MESSAGE_DELTA, thread_id: expect.any(String), content: CHILD_REPLY },
  {
    type: InternalEventType.AGENT_CONTEXT_APPEND,
    thread_id: expect.any(String),
    context: [{ role: 'assistant', content: CHILD_REPLY }],
  },
  { type: EventType.TOOL_RESPONSE, thread_id: ROOT_ID, tool_call_id: TOOL_CALL_ID },
  {
    type: InternalEventType.AGENT_CONTEXT_APPEND,
    thread_id: ROOT_ID,
    context: [{ role: 'tool', tool_call_id: TOOL_CALL_ID, content: CHILD_REPLY }],
  },
  { type: InternalEventType.AGENT_DONE, thread_id: expect.any(String), status: 'done' },
  { type: EventType.MODEL_MESSAGE, thread_id: ROOT_ID },
  { type: EventType.MODEL_MESSAGE_DELTA, thread_id: ROOT_ID, content: ROOT_FINAL },
  {
    type: InternalEventType.AGENT_CONTEXT_APPEND,
    thread_id: ROOT_ID,
    context: [{ role: 'assistant', content: ROOT_FINAL }],
  },
  { type: InternalEventType.AGENT_DONE, thread_id: ROOT_ID, status: 'done' },
];

const OUTPUT = {
  output: { thread_id: ROOT_ID, content: ROOT_FINAL },
};

const EXPECTED_ROOT_LLM_INPUT = [
  {
    messages: [
      { role: 'system', content: expect.stringContaining(INSTRUCTION) },
      { role: 'user', content: 'hello' },
    ],
  },
  {
    messages: [
      { role: 'system', content: expect.stringContaining(INSTRUCTION) },
      { role: 'user', content: 'hello' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: TOOL_CALL_ID,
            type: 'function',
            function: {
              name: 'create_sub_agent',
              arguments: CREATE_SUB_AGENT_ARGS,
            },
          },
        ],
      },
      { role: 'tool', tool_call_id: TOOL_CALL_ID, content: CHILD_REPLY },
    ],
  },
];

describe('orchestration: dynamic sub-agent', () => {
  it('delegates via create_sub_agent, routes child result to parent, then finishes', async () => {
    let agentThreadInput: AgentThreadConstructorInput = {
      lastUsedModel: null,
      resolveLastUsedModel: null,
      // AgentDefinition
      definition: {
        instruction: INSTRUCTION,
        // Undefined
        messages: undefined,
        responseFormat: undefined,
        iterationLimit: undefined,
        toolSets: undefined,
      },
      resolveModel: () =>
        Promise.resolve({
          model: {
            // This is an instance if ILLM
            client: {
              create: jest
                .fn()
                .mockImplementationOnce(() => createSubAgentStream())
                .mockImplementation(() => textReplyStream(ROOT_FINAL)),
              createNonStream: jest.fn(),
            },
            name: TEST_MODEL_NAME,
          },
          autoRouted: false,
          decision: null,
        }),
      threadId: ROOT_ID,
      title: 'orchestration-with-tools',
      // Undefined
      parent: undefined,
      agentInfo: undefined,
      context: undefined,
      currentContextUsage: undefined,
      preComputedCompletion: undefined,
      sandbox: undefined,
      execApprovalGate: undefined,
      capabilities: [dynamicSubAgents({ sandboxAvailable: false, tracing: NOOP_AGENT_TRACING })],
      capabilityState: undefined,
      // Default
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
    };

    let thread_1 = new AgentThread(agentThreadInput);
    let childLLM: ILLM | undefined;

    const createSubAgentThread: CreateDynamicSubAgentThread = async ({
      parentDefinition,
      request,
      threadId,
      parent,
    }) => {
      const client: ILLM = {
        create: jest.fn().mockImplementation(() => textReplyStream(CHILD_REPLY)),
        createNonStream: jest.fn().mockImplementation(() => textReplyStream(CHILD_REPLY)),
      };
      childLLM = client;

      const agentDefinition: AgentDefinition = {
        instruction: undefined,
        messages: [{ role: 'user', content: request.input }],
        responseFormat: undefined,
        iterationLimit: parentDefinition.iterationLimit,
        toolSets: undefined,
      };
      return new AgentThread({
        lastUsedModel: null,
        resolveLastUsedModel: null,
        definition: agentDefinition,
        resolveModel: () =>
          Promise.resolve({
            model: { client, name: CHILD_MODEL, params: { reasoning_effort: 'low' } },
            autoRouted: true,
            decision: {
              choice: 'standard',
              confidence: 1,
              probabilities: [{ value: 'standard', probability: 1 }],
            },
          }),
        threadId,
        title: request.name,
        parent,
        agentInfo: request,
        context: undefined,
        currentContextUsage: undefined,
        preComputedCompletion: undefined,
        sandbox: undefined,
        execApprovalGate: undefined,
        capabilities: undefined,
        capabilityState: undefined,
        tracing: NOOP_AGENT_TRACING,
        logger: makeSilentLogger(),
      });
    };

    let orchestratorInput: AgentThreadOrchestratorInput = {
      agentThreads: new Map([[thread_1.threadId, thread_1]]),
      createDynamicSubAgentThread: createSubAgentThread,
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      pendingTurnEvents: [],
      mcpServers: [],
    };

    const orchestrator = new AgentThreadOrchestrator(orchestratorInput);

    for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
      void _event;
    }
    const outcome = await driveUntilPauseOrDone(orchestrator.execute({ signal: new AbortController().signal }));
    expect(outcome.kind).toBe('done');
    if (outcome.kind !== 'done') {
      throw new Error('expected turn to run to completion');
    }

    expect(outcome.events).toMatchObject(EXPECTED_EVENTS);
    const toolDelta = outcome.events
      .filter(event => event.type === EventType.MODEL_MESSAGE_DELTA)
      .flatMap(event => event.tool_calls ?? [])
      .find(toolCall => toolCall.function?.name === 'create_sub_agent');
    const completedToolCall = outcome.events
      .filter(event => event.type === InternalEventType.AGENT_CONTEXT_APPEND)
      .flatMap(event => event.output)
      .filter(event => event.type === EventType.MODEL_MESSAGE)
      .flatMap(event => event.tool_calls ?? [])
      .find(toolCall => toolCall.function.name === 'create_sub_agent');
    expect(toolDelta?.tool_info).toMatchObject({ type: 'truefoundry-system', server_name: 'sub_agents' });
    expect(completedToolCall?.tool_info).toMatchObject({ type: 'truefoundry-system', server_name: 'sub_agents' });
    expect(outcome.result).toMatchObject(OUTPUT);
    expect(outcome.result.root_agent_error).toBeUndefined();
    expect(llmCreateInputs(threadModelClient(thread_1))).toMatchObject(EXPECTED_ROOT_LLM_INPUT);
    if (childLLM === undefined) {
      throw new Error('expected child LLM to be created');
    }
  });
});
