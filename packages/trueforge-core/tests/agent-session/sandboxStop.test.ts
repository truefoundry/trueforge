/**
 * The sandbox is stopped when a turn ends, driven through the same createTurn -> stream() seam
 * the HTTP layer uses. Cancel with an exec in flight lives in sandboxCancel.test.ts.
 */
import { EventType } from '../../src/agent-session/schemas/events';
import { CancellationReason } from '../../src/agent-session/schemas/turn';
import { Sessions } from '../../src/agent-session/Sessions';
import { InMemorySessionStore } from '../../src/agent-session/store/InMemorySessionStore';
import { TurnOffloadReason } from '../../src/agent-session/TurnHandle';
import type { ExtendedChatCompletionChunk, RawAssistantMessageWithUsage } from '../../src/core/llm/LLMTypes';
import type { SandboxProvider } from '../../src/core/sandbox/provider/Provider';
import { Sandbox } from '../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import {
  emptyLlmStream,
  makeAgentSpec,
  makeSilentLogger,
  makeTestResolver,
  TEST_ACTIVE_EXECUTOR_ID,
} from './testHelpers';

type LlmStream = AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown>;

function makeSandbox(
  existingSandboxId: string | null = 'sb-1',
  createGate: Promise<void> = Promise.resolve(),
  options?: {
    afterAllocated?: () => void;
    finishCreate?: Promise<void>;
  },
) {
  const stop = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
  const unsupported = () => Promise.reject(new Error('unsupported'));
  const provider: SandboxProvider = {
    type: 'test',
    envSupported: false,
    defaultExecTimeoutSeconds: 30,
    createSandbox: (_environment, createOptions) =>
      createGate.then(async () => {
        createOptions?.onAllocated?.('sb-1');
        options?.afterAllocated?.();
        if (options?.finishCreate !== undefined) {
          await options.finishCreate;
        }
        return { sandboxId: 'sb-1' };
      }),
    stop,
    createSecret: unsupported,
    updateSecret: unsupported,
    deleteSecret: unsupported,
    exec: () => Promise.resolve({ success: true, response: { exitCode: 0, result: '' } }),
    getAdditionalInstructions: () => undefined,
    getToolResultDumpDir: () => '/tmp/tool-results',
    getGitCredentialsPath: () => '/tmp/.git-credentials',
    getFileUploadsDir: () => '/tmp/uploads',
    getSkillsDir: () => '/tmp/skills',
    getSkillDownloaderPath: () => '/tmp/skill_downloader.py',
    getArtifactTransferPath: () => '/tmp/artifact_transfer.py',
    getArtifactsDir: () => '/tmp/artifacts',
    downloadFile: unsupported,
    uploadFile: () => Promise.resolve(),
    createCodeModeTransport: () => {
      throw new Error('unsupported');
    },
  };
  const sandbox = new Sandbox({
    provider,
    existingSandboxId: existingSandboxId ?? undefined,
    codeModeApprovalTimeoutMs: 60_000,
    mcpRequestTimeoutMs: 60_000,
    mcpConnectTimeoutMs: 5_000,
    logger: makeSilentLogger(),
    tracing: NOOP_AGENT_TRACING,
  });
  return { sandbox, stop };
}

function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>(resolve => {
    open = resolve;
  });
  return { opened, open };
}

async function createSession() {
  const sessions = new Sessions({ sessionStore: new InMemorySessionStore() });
  return await sessions.create({
    tenant_id: 'tenant-1',
    session_id: 's1',
    created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
    agent: { type: 'inline', spec: makeAgentSpec({ config: { sandbox: { enabled: true } } }) },
    external_id: null,
  });
}

async function startTurn(input: { llmCreate: () => LlmStream }) {
  const { sandbox, stop } = makeSandbox();
  const session = await createSession();
  const controller = new AbortController();
  const turn = await session.createTurn({
    turn_id: 'turn-1',
    active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
    input: [{ type: EventType.USER_MESSAGE, content: 'hello' }],
    previous_turn_id: 'none',
    abortController: controller,
    resolver: makeTestResolver({ sandbox, llmCreate: input.llmCreate }),
  });
  return { session, turn, controller, stop };
}

async function drain(turn: { stream(): AsyncGenerator<unknown> }): Promise<void> {
  for await (const event of turn.stream()) void event;
}

describe('stopping the sandbox when a turn ends', () => {
  it('stops it when the turn completes', async () => {
    const { turn, stop } = await startTurn({ llmCreate: () => emptyLlmStream() });

    await drain(turn);

    expect(turn.state.status).toBe('done');
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith('sb-1');
  });

  it('stops it when the turn fails', async () => {
    const { turn, stop } = await startTurn({
      llmCreate: () => {
        throw new Error('model unavailable');
      },
    });

    await drain(turn);

    expect(turn.state.status).toBe('error');
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('stops it once when the turn is cancelled while the model is running', async () => {
    const llmGate = gate();
    const { turn, controller, stop } = await startTurn({
      llmCreate: async function* () {
        await llmGate.opened;
        return yield* emptyLlmStream();
      },
    });
    const drained = drain(turn);

    controller.abort(CancellationReason.ClientCancelled);
    llmGate.open();
    await drained;

    expect(turn.state.status).toBe('cancelled');
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('leaves it running when the turn is offloaded', async () => {
    const llmGate = gate();
    const { turn, controller, stop } = await startTurn({
      llmCreate: async function* () {
        await llmGate.opened;
        return yield* emptyLlmStream();
      },
    });
    const drained = drain(turn);

    controller.abort(TurnOffloadReason);
    llmGate.open();
    await drained;

    expect(stop).not.toHaveBeenCalled();
  });

  it('leaves it running when a newer turn already ended this one', async () => {
    const llmGate = gate();
    const { session, turn, stop } = await startTurn({
      llmCreate: async function* () {
        await llmGate.opened;
        return yield* emptyLlmStream();
      },
    });
    const drained = drain(turn);
    // The turn row exists once the stream has emitted turn.created.
    await new Promise(resolve => setTimeout(resolve, 50));

    await session.freezeTurn({ turn_id: 'turn-1', reason: CancellationReason.CancelledForNextTurn });
    llmGate.open();
    await drained;

    expect(stop).not.toHaveBeenCalled();
  });
});

describe('a stopped sandbox handle', () => {
  it('refuses work started after the stop, even when no sandbox existed yet', async () => {
    const { sandbox, stop } = makeSandbox(null);

    await sandbox.stop();

    await expect(sandbox.getToolResultDumpDir()).rejects.toThrow('Sandbox was stopped');
    expect(stop).not.toHaveBeenCalled();
  });

  it('refuses work started after the stop of an existing sandbox', async () => {
    const { sandbox, stop } = makeSandbox();

    await sandbox.stop();

    await expect(sandbox.getToolResultDumpDir()).rejects.toThrow('Sandbox was stopped');
    expect(stop).toHaveBeenCalledWith('sb-1');
  });

  it('stops a sandbox that is still being created, and does not use it', async () => {
    const created = gate();
    const { sandbox, stop } = makeSandbox(null, created.opened);

    const work = sandbox.getToolResultDumpDir();
    const refused = expect(work).rejects.toThrow('Sandbox was stopped');
    // Does not wait for the creation.
    await sandbox.stop();
    expect(stop).not.toHaveBeenCalled();
    created.open();
    await refused;

    expect(stop).toHaveBeenCalledWith('sb-1');
  });

  it('stops a sandbox as soon as create publishes its id, before create finishes', async () => {
    const created = gate();
    const finishCreate = gate();
    const allocated = gate();
    const { sandbox, stop } = makeSandbox(null, created.opened, {
      afterAllocated: () => {
        allocated.open();
      },
      finishCreate: finishCreate.opened,
    });

    const work = sandbox.getToolResultDumpDir();
    const refused = expect(work).rejects.toThrow('Sandbox was stopped');
    created.open();
    await allocated.opened;

    await sandbox.stop();
    expect(stop).toHaveBeenCalledWith('sb-1');

    finishCreate.open();
    await refused;
  });

  it('refuses work that already passed readiness when stop lands during the provider call', async () => {
    let phase: 'init' | 'ready' = 'init';
    const enteredUserUpload = gate();
    const allowUserUpload = gate();
    let userUploads = 0;
    const stop = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
    const unsupported = () => Promise.reject(new Error('unsupported'));
    const provider: SandboxProvider = {
      type: 'test',
      envSupported: false,
      defaultExecTimeoutSeconds: 30,
      createSandbox: () => Promise.resolve({ sandboxId: 'sb-1' }),
      stop,
      createSecret: unsupported,
      updateSecret: unsupported,
      deleteSecret: unsupported,
      exec: () => Promise.resolve({ success: true, response: { exitCode: 0, result: '' } }),
      getAdditionalInstructions: () => undefined,
      getToolResultDumpDir: () => '/tmp/tool-results',
      getGitCredentialsPath: () => '/tmp/.git-credentials',
      getFileUploadsDir: () => '/tmp/uploads',
      getSkillsDir: () => '/tmp/skills',
      getSkillDownloaderPath: () => '/tmp/skill_downloader.py',
      getArtifactTransferPath: () => '/tmp/artifact_transfer.py',
      getArtifactsDir: () => '/tmp/artifacts',
      downloadFile: unsupported,
      uploadFile: async () => {
        if (phase === 'ready') {
          userUploads++;
          enteredUserUpload.open();
          await allowUserUpload.opened;
        }
      },
      createCodeModeTransport: () => {
        throw new Error('unsupported');
      },
    };
    const sandbox = new Sandbox({
      provider,
      existingSandboxId: 'sb-1',
      codeModeApprovalTimeoutMs: 60_000,
      mcpRequestTimeoutMs: 60_000,
      mcpConnectTimeoutMs: 5_000,
      logger: makeSilentLogger(),
      tracing: NOOP_AGENT_TRACING,
    });

    // Warm init so the next upload is past ensureReadySandbox when it hits the provider.
    await sandbox.uploadFile({
      id: 'f1',
      name: 'warm.txt',
      mime: 'text/plain',
      source: { type: 'content', content: Buffer.from('w') },
    });
    phase = 'ready';

    const work = sandbox.uploadFile({
      id: 'f2',
      name: 'late.txt',
      mime: 'text/plain',
      source: { type: 'content', content: Buffer.from('x') },
    });
    await enteredUserUpload.opened;
    await sandbox.stop();
    allowUserUpload.open();

    // Without a post-call check, this upload would resolve after stop and look successful.
    await expect(work).rejects.toThrow('Sandbox was stopped');
    expect(stop.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(userUploads).toBe(1);
  });
});
