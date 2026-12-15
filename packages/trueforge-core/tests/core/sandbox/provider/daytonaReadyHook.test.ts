import { Daytona, DaytonaError, Sandbox } from '@daytona/sdk';
import { DaytonaSandboxProvider } from '../../../../src/core/sandbox/provider/DaytonaProvider';
import type { SandboxReadyContext, SandboxReadyHook } from '../../../../src/core/sandbox/provider/Provider';
import { makeSilentLogger } from '../../harnessMocks';

let sandboxCounter = 0;

// The provider caches sandboxes in static maps, so every test uses its own sandbox name.
function nextSandboxId(): string {
  sandboxCounter += 1;
  return `test-tenant.00000000-0000-0000-0000-${String(sandboxCounter).padStart(12, '0')}`;
}

function makeSandbox({
  name,
  state,
  executeCommand,
  networkBlockAll = false,
}: {
  name: string;
  state: string;
  executeCommand: jest.Mock;
  networkBlockAll?: boolean;
}): Sandbox {
  const sandbox: Sandbox = Object.assign(Object.create(Sandbox.prototype), {
    name,
    state,
    recoverable: false,
    networkBlockAll,
    refreshData: jest.fn().mockResolvedValue(undefined),
    process: { executeCommand },
    fs: { uploadFile: jest.fn().mockResolvedValue(undefined), deleteFile: jest.fn().mockResolvedValue(undefined) },
  });
  Object.assign(sandbox, {
    start: jest.fn(() => {
      Object.assign(sandbox, { state: 'started' });
      return Promise.resolve();
    }),
  });
  return sandbox;
}

function makeProvider({
  sandbox,
  onSandboxReady,
}: {
  sandbox: Sandbox;
  onSandboxReady: SandboxReadyHook | undefined;
}): DaytonaSandboxProvider {
  // useDeprecatedPolling keeps the constructor from opening the event-stream WebSocket.
  const client = new Daytona({ apiKey: 'dtn-test', useDeprecatedPolling: true, requestTimeoutMs: 1000 });
  jest.spyOn(client, 'get').mockResolvedValue(sandbox);

  return new DaytonaSandboxProvider({
    client,
    apiKey: 'dtn-test',
    tenantName: 'test-tenant',
    timeoutMs: 1000,
    autoStopIntervalInMinutes: 5,
    autoArchiveIntervalInMinutes: 60,
    autoDeleteIntervalInMinutes: 7200,
    fileMaxBytesForDownload: 1024,
    onSandboxReady,
    logger: makeSilentLogger(),
  });
}

function recordingHook(): { hook: SandboxReadyHook; calls: SandboxReadyContext[] } {
  const calls: SandboxReadyContext[] = [];
  return {
    calls,
    hook: ctx => {
      calls.push(ctx);
      return Promise.resolve();
    },
  };
}

const ok = { exitCode: 0, result: 'ok' };

afterEach(() => {
  jest.restoreAllMocks();
});

describe('DaytonaSandboxProvider onSandboxReady', () => {
  it('changes nothing when no hook is configured', async () => {
    const name = nextSandboxId();
    const executeCommand = jest.fn().mockResolvedValue(ok);
    const provider = makeProvider({
      sandbox: makeSandbox({ name, state: 'started', executeCommand }),
      onSandboxReady: undefined,
    });

    const result = await provider.exec({ sandboxId: name, command: 'ls' });

    expect(result).toEqual({ success: true, response: ok });
    expect(executeCommand).toHaveBeenCalledTimes(1);
  });

  it('runs the hook as "attached" when a running sandbox is first used', async () => {
    const name = nextSandboxId();
    const executeCommand = jest.fn().mockResolvedValue(ok);
    const { hook, calls } = recordingHook();
    const provider = makeProvider({ sandbox: makeSandbox({ name, state: 'started', executeCommand }), onSandboxReady: hook });

    await provider.exec({ sandboxId: name, command: 'ls' });
    await provider.exec({ sandboxId: name, command: 'ls' });

    expect(calls.map(c => [c.sandboxId, c.reason, c.egressRestricted])).toEqual([[name, 'attached', false]]);
  });

  it('runs the hook as "resumed" after a cold restore starts a stopped sandbox', async () => {
    const name = nextSandboxId();
    const executeCommand = jest.fn().mockResolvedValue(ok);
    const sandbox = makeSandbox({ name, state: 'stopped', executeCommand });
    const { hook, calls } = recordingHook();

    await makeProvider({ sandbox, onSandboxReady: hook }).exec({ sandboxId: name, command: 'ls' });

    expect(sandbox.start).toHaveBeenCalledTimes(1);
    expect(calls.map(c => c.reason)).toEqual(['resumed']);
  });

  it('runs the hook as "resumed" after hot recovery, before the retry', async () => {
    const name = nextSandboxId();
    const order: string[] = [];
    const executeCommand = jest
      .fn()
      .mockRejectedValueOnce(new DaytonaError('sandbox not running', 400))
      .mockImplementation(() => {
        order.push('retry');
        return Promise.resolve(ok);
      });
    const sandbox = makeSandbox({ name, state: 'started', executeCommand });
    Object.assign(sandbox, {
      refreshData: jest.fn(() => {
        Object.assign(sandbox, { state: 'stopped' });
        return Promise.resolve();
      }),
    });
    const reasons: string[] = [];
    const hook: SandboxReadyHook = ctx => {
      reasons.push(ctx.reason);
      order.push(`hook:${ctx.reason}`);
      return Promise.resolve();
    };

    const result = await makeProvider({ sandbox, onSandboxReady: hook }).exec({ sandboxId: name, command: 'ls' });

    expect(result).toEqual({ success: true, response: ok });
    expect(reasons).toEqual(['attached', 'resumed']);
    expect(order).toEqual(['hook:attached', 'hook:resumed', 'retry']);
  });

  it('runs the hook once for concurrent first uses of the same sandbox', async () => {
    const name = nextSandboxId();
    const executeCommand = jest.fn().mockResolvedValue(ok);
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    let hookRuns = 0;
    const hook: SandboxReadyHook = async () => {
      hookRuns += 1;
      await gate;
    };
    const provider = makeProvider({ sandbox: makeSandbox({ name, state: 'started', executeCommand }), onSandboxReady: hook });

    const first = provider.exec({ sandboxId: name, command: 'a' });
    const second = provider.exec({ sandboxId: name, command: 'b' });
    await new Promise(resolve => setImmediate(resolve));
    release();
    await Promise.all([first, second]);

    expect(hookRuns).toBe(1);
  });

  it('does not fail the operation when the hook throws', async () => {
    const name = nextSandboxId();
    const executeCommand = jest.fn().mockResolvedValue(ok);
    const hook: SandboxReadyHook = () => Promise.reject(new Error('hook failed'));

    const result = await makeProvider({
      sandbox: makeSandbox({ name, state: 'started', executeCommand }),
      onSandboxReady: hook,
    }).exec({ sandboxId: name, command: 'ls' });

    expect(result).toEqual({ success: true, response: ok });
  });

  it('reports restricted egress and runs hook commands straight on the sandbox', async () => {
    const name = nextSandboxId();
    const executeCommand = jest.fn().mockResolvedValue(ok);
    const contexts: SandboxReadyContext[] = [];
    const hook: SandboxReadyHook = async ctx => {
      contexts.push(ctx);
      await ctx.exec({ command: 'probe', timeoutSeconds: 5 });
    };

    await makeProvider({
      sandbox: makeSandbox({ name, state: 'started', executeCommand, networkBlockAll: true }),
      onSandboxReady: hook,
    }).exec({ sandboxId: name, command: 'ls' });

    expect(contexts.map(c => c.egressRestricted)).toEqual([true]);
    expect(executeCommand).toHaveBeenNthCalledWith(1, 'probe', undefined, {}, 5);
  });
});
