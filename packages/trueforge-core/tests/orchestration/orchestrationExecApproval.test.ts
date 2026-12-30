/** Exec review, then a session allow that covers later shell commands. */
import type { Decision, IDecisionModel } from '../../src/core/decision/IDecisionModel';
import { EventType, newEventId } from '../../src/core/events/schema';
import { ExecApprovalGate } from '../../src/core/execApproval/ExecApprovalGate';
import { EXEC_DECISION_QUESTION } from '../../src/core/execApproval/question';
import { getEmptyUsage } from '../../src/core/llm/LLMTypes';
import { AgentThread } from '../../src/core/runtime/AgentThread';
import {
  InternalEventType,
  type AgentThreadConstructorInput,
  type AgentThreadExecutionEvent,
} from '../../src/core/runtime/AgentThread.types';
import { AgentThreadOrchestrator } from '../../src/core/runtime/AgentThreadOrchestrator';
import type { ExecResult, SandboxProvider } from '../../src/core/sandbox/provider/Provider';
import { Sandbox, SANDBOX_EXEC_TOOL_NAME, SANDBOX_MCP_SERVER_ID } from '../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger, TEST_MODEL_NAME } from '../core/harnessMocks';
import { driveUntilPauseOrDone, textReplyStream } from './helpers/helpers';

const ROOT_ID = 'thread_root';
const FIRST_EXEC_CALL_ID = 'call-exec-1';
const SECOND_EXEC_CALL_ID = 'call-exec-2';
const FIRST_EXEC_ARGS = JSON.stringify({ intent: 'Remove a file', command: 'rm -rf /tmp/scratch' });
const SECOND_EXEC_ARGS = JSON.stringify({ intent: 'Stop a process', command: 'kill 1' });
const INSTRUCTION = 'You are running in a test setup.';

function decisionWith(probability: number): Decision {
  return {
    model: 'jev',
    answers: [{ type: 'predicate', name: EXEC_DECISION_QUESTION.name, probability }],
    usage: {
      input_tokens: 0,
      input_tokens_details: { cache_write_tokens: 0, cached_tokens: 0 },
      output_tokens: 0,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 0,
    },
  };
}

function readyExec(): Promise<ExecResult> {
  return Promise.resolve({ success: true, response: { exitCode: 0, result: 'ok' } });
}

function makeProvider(): SandboxProvider {
  const unsupportedOrgSecret = () => Promise.reject(new Error('test provider does not support org secrets'));
  return {
    type: 'test',
    envSupported: false,
    defaultExecTimeoutSeconds: 60,
    createSandbox: () => Promise.resolve({ sandboxId: 'raw-1' }),
    createSecret: unsupportedOrgSecret,
    updateSecret: unsupportedOrgSecret,
    deleteSecret: unsupportedOrgSecret,
    exec: () => readyExec(),
    getAdditionalInstructions: () => undefined,
    getToolResultDumpDir: () => '/prov/tool-results',
    getGitCredentialsPath: () => '/prov/.git-credentials',
    getFileUploadsDir: () => '/prov/uploads',
    getSkillsDir: () => '/prov/skills',
    getSkillDownloaderPath: () => '/prov/skill_downloader.py',
    getArtifactTransferPath: () => '/prov/artifact_transfer_v1.py',
    getArtifactsDir: () => '/prov/artifacts',
    downloadFile: jest.fn(),
    uploadFile: jest.fn().mockResolvedValue(undefined),
    createCodeModeTransport: jest.fn(),
  };
}

// eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
async function* execToolCallStream(input: { id: string; arguments: string }) {
  yield {
    id: `chunk-${input.id}`,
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
              id: input.id,
              type: 'function',
              function: { name: SANDBOX_EXEC_TOOL_NAME, arguments: input.arguments },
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
          id: input.id,
          type: 'function',
          function: { name: SANDBOX_EXEC_TOOL_NAME, arguments: input.arguments },
        },
      ],
    },
    usage: getEmptyUsage(),
    finish_reason: 'tool_calls',
  };
}

function makeExecApprovalHarness(): {
  orchestrator: AgentThreadOrchestrator;
  sandbox: Sandbox;
  classifierCreate: jest.Mock;
} {
  const sandbox = new Sandbox({
    provider: makeProvider(),
    codeModeApprovalTimeoutMs: 120_000,
    mcpRequestTimeoutMs: 60_000,
    mcpConnectTimeoutMs: 5_000,
    logger: makeSilentLogger(),
    tracing: NOOP_AGENT_TRACING,
  });
  const classifierCreate = jest.fn<ReturnType<IDecisionModel['create']>, Parameters<IDecisionModel['create']>>(() =>
    Promise.resolve(decisionWith(0.1)),
  );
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
              .mockImplementationOnce(() => execToolCallStream({ id: FIRST_EXEC_CALL_ID, arguments: FIRST_EXEC_ARGS }))
              .mockImplementationOnce(() =>
                execToolCallStream({ id: SECOND_EXEC_CALL_ID, arguments: SECOND_EXEC_ARGS }),
              )
              .mockImplementation(() => textReplyStream('done')),
            createNonStream: jest.fn(),
          },
          name: TEST_MODEL_NAME,
        },
        autoRouted: false,
        decision: null,
      }),
    threadId: ROOT_ID,
    title: 'orchestration-exec-approval',
    parent: undefined,
    agentInfo: undefined,
    context: undefined,
    currentContextUsage: undefined,
    preComputedCompletion: undefined,
    sandbox,
    execApprovalGate: new ExecApprovalGate({
      classifier: () =>
        Promise.resolve({ client: { create: classifierCreate }, properties: { contextLength: 16_000 } }),
      minConfidence: 0.6,
      logger: makeSilentLogger(),
    }),
    capabilities: undefined,
    capabilityState: undefined,
    tracing: NOOP_AGENT_TRACING,
    logger: makeSilentLogger(),
  };

  const thread = new AgentThread(agentThreadInput);
  const orchestrator = new AgentThreadOrchestrator({
    agentThreads: new Map([[thread.threadId, thread]]),
    createDynamicSubAgentThread: () => Promise.reject(new Error('unexpected sub-agent in exec approval test')),
    tracing: NOOP_AGENT_TRACING,
    logger: makeSilentLogger(),
    pendingTurnEvents: [],
    mcpServers: [],
  });
  return { orchestrator, sandbox, classifierCreate };
}

function reviewEvents(events: AgentThreadExecutionEvent[]): AgentThreadExecutionEvent[] {
  return events.filter(event => event.type === EventType.TOOL_AUTO_APPROVAL_REVIEW);
}

async function driveFirstStep(orchestrator: AgentThreadOrchestrator) {
  for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
    void _event;
  }
  return driveUntilPauseOrDone(orchestrator.execute({ signal: new AbortController().signal }));
}

describe('orchestration: auto approval review event', () => {
  it('records an allowed command before it runs', async () => {
    const { orchestrator, classifierCreate } = makeExecApprovalHarness();
    classifierCreate.mockImplementation(() => Promise.resolve(decisionWith(0.9)));

    const done = await driveFirstStep(orchestrator);
    expect(done.kind).toBe('done');
    expect(reviewEvents(done.events)).toEqual([
      expect.objectContaining({ tool_call_id: FIRST_EXEC_CALL_ID, review: { decision: 'allow', confidence: 0.9 } }),
      expect.objectContaining({ tool_call_id: SECOND_EXEC_CALL_ID, review: { decision: 'allow', confidence: 0.9 } }),
    ]);
    const types = done.events.map(event => event.type);
    expect(types).not.toContain(EventType.TOOL_APPROVAL_REQUIRED);
    expect(types.indexOf(EventType.TOOL_AUTO_APPROVAL_REVIEW)).toBeLessThan(types.indexOf(EventType.TOOL_RESPONSE));
  });

  it('asks for approval with no confidence when classification fails', async () => {
    const { orchestrator, classifierCreate } = makeExecApprovalHarness();
    classifierCreate.mockImplementation(() => Promise.reject(new Error('classifier unavailable')));

    const paused = await driveFirstStep(orchestrator);
    expect(paused.kind).toBe('paused');
    expect(reviewEvents(paused.events)).toEqual([
      expect.objectContaining({
        tool_call_id: FIRST_EXEC_CALL_ID,
        review: { decision: 'ask_for_approval', confidence: null },
      }),
    ]);
  });
});

describe('orchestration: exec session allow', () => {
  it('persists an exec session allow and skips later classification', async () => {
    const { orchestrator, sandbox, classifierCreate } = makeExecApprovalHarness();

    for await (const _event of orchestrator.send([{ type: EventType.USER_MESSAGE, content: 'hello' }])) {
      void _event;
    }
    const iterator = orchestrator.execute({ signal: new AbortController().signal });

    const paused = await driveUntilPauseOrDone(iterator);
    expect(paused.kind).toBe('paused');
    const modelMessage = paused.events.find(event => event.type === EventType.MODEL_MESSAGE);
    expect(modelMessage).toBeDefined();
    expect(reviewEvents(paused.events)).toEqual([
      expect.objectContaining({
        thread_id: ROOT_ID,
        tool_call_id: FIRST_EXEC_CALL_ID,
        source_event_id: modelMessage?.id,
        review: { decision: 'ask_for_approval', confidence: 0.1 },
      }),
    ]);
    const types = paused.events.map(event => event.type);
    expect(types.indexOf(EventType.TOOL_AUTO_APPROVAL_REVIEW)).toBeLessThan(
      types.indexOf(EventType.TOOL_APPROVAL_REQUIRED),
    );
    expect(paused.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: EventType.TOOL_APPROVAL_REQUIRED,
          thread_id: ROOT_ID,
          tool_calls: [{ id: FIRST_EXEC_CALL_ID, source_event_id: modelMessage?.id }],
        }),
      ]),
    );
    expect(classifierCreate).toHaveBeenCalledTimes(1);

    for await (const _batch of orchestrator.send([
      {
        type: EventType.USER_TOOL_APPROVAL_POLICY,
        id: newEventId(),
        created_at: new Date().toISOString(),
        policies: [
          { server_name: SANDBOX_MCP_SERVER_ID, name: SANDBOX_EXEC_TOOL_NAME, policy: { type: 'allow_session' } },
        ],
      },
    ])) {
      void _batch;
    }
    orchestrator.wake();

    const resumed = await driveUntilPauseOrDone(iterator);
    expect(resumed.kind).toBe('done');
    expect(sandbox.getApprovalPolicies()).toEqual({ [SANDBOX_EXEC_TOOL_NAME]: { type: 'allow_session' } });
    // Second exec would have been reviewed too, but the session allow skips the classifier.
    expect(classifierCreate).toHaveBeenCalledTimes(1);
    expect(reviewEvents(resumed.events)).toEqual([]);
    expect(resumed.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: InternalEventType.APPROVAL_POLICY_APPLY,
          mcp_servers_patches: [
            {
              id: SANDBOX_MCP_SERVER_ID,
              name: SANDBOX_MCP_SERVER_ID,
              approval_policies: { [SANDBOX_EXEC_TOOL_NAME]: { type: 'allow_session' } },
            },
          ],
        }),
      ]),
    );
  });
});
