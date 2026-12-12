/**
 * Cancelling a turn while a sandbox `exec` is in flight, driven through the same
 * createTurn → stream() seam the HTTP layer uses.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { EventType } from '../../src/agent-session/schemas/events';
import { CancellationReason } from '../../src/agent-session/schemas/turn';
import { Sessions } from '../../src/agent-session/Sessions';
import { InMemorySessionStore } from '../../src/agent-session/store/InMemorySessionStore';
import { TurnOffloadReason } from '../../src/agent-session/TurnHandle';
import type { ExtendedChatCompletionChunk, RawAssistantMessageWithUsage } from '../../src/core/llm/LLMTypes';
import { getEmptyUsage } from '../../src/core/llm/LLMTypes';
import type { ExecResult, SandboxExecParams, SandboxProvider } from '../../src/core/sandbox/provider/Provider';
import { Sandbox } from '../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import { withTimeout } from '../../src/core/util/promiseUtils';
import { makeAgentSpec, makeSilentLogger, makeTestResolver, TEST_ACTIVE_EXECUTOR_ID } from './testHelpers';

/** Only a command carrying this marker blocks; sandbox init commands return immediately. */
const LONG_COMMAND = 'sleep-forever';
/** Comfortably above scheduling jitter, far below the stand-in command's own 20s lifetime. */
const CANCEL_DEADLINE_MS = 5_000;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A sandbox whose exec runs a real OS process, so "did cancel reach it" is observable. */
function makeProcessSandbox(options: { supportsStop: boolean }) {
  const children: ChildProcess[] = [];
  let signalExecStarted: () => void = () => undefined;
  const execStarted = new Promise<void>(resolve => {
    signalExecStarted = resolve;
  });
  let longChild: ChildProcess | undefined;

  const unsupported = () => Promise.reject(new Error('unsupported'));
  const stop = (): Promise<void> => {
    for (const child of children) {
      child.kill('SIGKILL');
    }
    return Promise.resolve();
  };
  const provider: SandboxProvider = {
    type: 'test',
    envSupported: false,
    defaultExecTimeoutSeconds: 30,
    createSandbox: () => Promise.resolve({ sandboxId: 'sb-1' }),
    ...(options.supportsStop ? { stop } : {}),
    createSecret: unsupported,
    updateSecret: unsupported,
    deleteSecret: unsupported,
    exec: (params: SandboxExecParams): Promise<ExecResult> => {
      if (!params.command.includes(LONG_COMMAND)) {
        return Promise.resolve({ success: true, response: { exitCode: 0, result: '' } });
      }
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => undefined, 20000)'], { stdio: 'ignore' });
      children.push(child);
      longChild = child;
      signalExecStarted();
      return new Promise<ExecResult>(resolve => {
        child.on('exit', code => {
          resolve({ success: true, response: { exitCode: code ?? 0, result: 'done' } });
        });
      });
    },
    getAdditionalInstructions: () => undefined,
    getToolResultDumpDir: () => '/tmp/tool-results',
    getGitCredentialsPath: () => '/tmp/.git-credentials',
    getFileUploadsDir: () => '/tmp/uploads',
    getSkillsDir: () => '/tmp/skills',
    getSkillDownloaderPath: () => '/tmp/skill_downloader.py',
    getArtifactTransferPath: () => '/tmp/artifact_transfer.py',
    getArtifactsDir: () => '/tmp/artifacts',
    downloadFile: () => Promise.reject(new Error('unsupported')),
    uploadFile: () => Promise.resolve(),
    createCodeModeTransport: () => {
      throw new Error('unsupported');
    },
  };

  const sandbox = new Sandbox({
    provider,
    codeModeApprovalsEnabled: false,
    codeModeApprovalTimeoutMs: 60_000,
    mcpRequestTimeoutMs: 60_000,
    mcpConnectTimeoutMs: 5_000,
    logger: makeSilentLogger(),
    tracing: NOOP_AGENT_TRACING,
  });

  return {
    sandbox,
    execStarted,
    killAll: stop,
    longCommandPid: () => longChild?.pid,
  };
}

/** Calls whichever name the sandbox exec tool was registered under in this turn. */
// eslint-disable-next-line @typescript-eslint/require-await -- generator fixture, not awaiting I/O
async function* execToolCallStream(
  body: unknown,
): AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown> {
  const tools = (body as { tools?: { function?: { name?: string; description?: string } }[] }).tools ?? [];
  const name = tools.find(tool => tool.function?.description?.includes('persistent sandbox environment'))?.function
    ?.name;
  if (name === undefined) {
    throw new Error('sandbox exec tool was not offered to the model');
  }
  const toolCall = {
    id: 'call-exec',
    type: 'function' as const,
    function: { name, arguments: JSON.stringify({ intent: 'run it', command: LONG_COMMAND }) },
  };
  yield {
    id: 'chunk-exec',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test-model',
    choices: [
      {
        index: 0,
        delta: { role: 'assistant', tool_calls: [{ index: 0, ...toolCall }] },
        finish_reason: 'tool_calls',
      },
    ],
  };
  return {
    output: { role: 'assistant', content: null, tool_calls: [toolCall] },
    usage: getEmptyUsage(),
    finish_reason: 'tool_calls',
  };
}

async function createSession() {
  const store = new InMemorySessionStore();
  const sessions = new Sessions({ sessionStore: store });
  const session = await sessions.create({
    tenant_id: 'tenant-1',
    session_id: 's1',
    created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
    agent: { type: 'inline', spec: makeAgentSpec({ config: { sandbox: { enabled: true } } }) },
    external_id: null,
  });
  return session;
}

describe('cancelling a turn with a sandbox exec in flight', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    for (const cleanup of cleanups) {
      await cleanup();
    }
    cleanups.length = 0;
  });

  async function startTurnBlockedOnExec(input: { supportsStop: boolean; abortWith: unknown }) {
    const harness = makeProcessSandbox({ supportsStop: input.supportsStop });
    cleanups.push(harness.killAll);
    const session = await createSession();
    const controller = new AbortController();
    const turn = await session.createTurn({
      turn_id: 'turn-cancel-exec',
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      input: [{ type: EventType.USER_MESSAGE, content: 'run a long command' }],
      previous_turn_id: 'none',
      abortController: controller,
      resolver: makeTestResolver({ sandbox: harness.sandbox, llmCreate: body => execToolCallStream(body) }),
    });

    const drained = (async () => {
      for await (const event of turn.stream()) void event;
    })();

    await harness.execStarted;
    const pid = harness.longCommandPid();
    expect(pid).toBeDefined();
    expect(isAlive(pid ?? 0)).toBe(true);

    controller.abort(input.abortWith);
    return { turn, drained, pid: pid ?? 0 };
  }

  it('stops the sandbox, so the running command is killed and the turn settles', async () => {
    const { turn, drained, pid } = await startTurnBlockedOnExec({
      supportsStop: true,
      abortWith: CancellationReason.ClientCancelled,
    });

    // The deadline is what makes this a regression test: the command would exit on its own
    // eventually, so only a cancel that reaches the sandbox settles the stream this quickly.
    await withTimeout(drained, CANCEL_DEADLINE_MS, 'turn stream after cancel');
    expect(isAlive(pid)).toBe(false);
    expect(turn.state.status).toBe('cancelled');
  }, 30_000);

  it('leaves the sandbox alone when the turn is offloaded to another replica', async () => {
    const { drained, pid } = await startTurnBlockedOnExec({
      supportsStop: true,
      abortWith: TurnOffloadReason,
    });

    await new Promise(resolve => setTimeout(resolve, 300));
    expect(isAlive(pid)).toBe(true);

    process.kill(pid, 'SIGKILL');
    await drained;
  }, 30_000);

  it('does not fail the cancellation when the provider cannot stop', async () => {
    const { turn, drained, pid } = await startTurnBlockedOnExec({
      supportsStop: false,
      abortWith: CancellationReason.ClientCancelled,
    });

    await new Promise(resolve => setTimeout(resolve, 300));
    expect(isAlive(pid)).toBe(true);

    process.kill(pid, 'SIGKILL');
    await drained;
    expect(turn.state.status).toBe('cancelled');
  }, 30_000);
});
