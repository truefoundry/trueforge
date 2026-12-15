import { Daytona, DaytonaError, type Sandbox } from '@daytona/sdk';
import { DaytonaSandboxProvider } from '../../../../src/core/sandbox/provider/DaytonaProvider';
import { SandboxErrorNotRecoverable, SandboxNotAvailableError } from '../../../../src/core/sandbox/SandboxErrors';
import { makeSilentLogger } from '../../harnessMocks';

const API_URL = 'https://daytona.test/api';
const TENANT = 'test-tenant';

function makeProvider(): { provider: DaytonaSandboxProvider; client: Daytona } {
  const client = new Daytona({ apiKey: 'dtn-test', useDeprecatedPolling: true, requestTimeoutMs: 1000 });
  const provider = new DaytonaSandboxProvider({
    client,
    apiKey: 'dtn-test',
    apiUrl: API_URL,
    tenantName: TENANT,
    timeoutMs: 1000,
    autoStopIntervalInMinutes: 5,
    autoArchiveIntervalInMinutes: 60,
    autoDeleteIntervalInMinutes: 7200,
    fileMaxBytesForDownload: 1024,
    logger: makeSilentLogger(),
  });
  return { provider, client };
}

function makeFakeSandbox(overrides: {
  name: string;
  state: string;
  recoverable?: boolean;
  executeCommand?: jest.Mock;
  waitUntilStarted?: jest.Mock;
}): {
  sandbox: Sandbox;
  recover: jest.Mock;
  start: jest.Mock;
  waitUntilStarted: jest.Mock;
  refreshData: jest.Mock;
  executeCommand: jest.Mock;
} {
  const recover = jest.fn().mockResolvedValue(undefined);
  const start = jest.fn().mockResolvedValue(undefined);
  const waitUntilStarted = overrides.waitUntilStarted ?? jest.fn().mockResolvedValue(undefined);
  const refreshData = jest.fn().mockResolvedValue(undefined);
  const executeCommand = overrides.executeCommand ?? jest.fn().mockResolvedValue({ exitCode: 0, result: 'ok' });

  const sandbox: Sandbox = Object.assign(Object.create(null), {
    name: overrides.name,
    state: overrides.state,
    recoverable: overrides.recoverable,
    recover,
    start,
    waitUntilStarted,
    refreshData,
    process: { executeCommand },
  });

  return { sandbox, recover, start, waitUntilStarted, refreshData, executeCommand };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('DaytonaSandboxProvider resume / recovery state handling', () => {
  it('calls recover() only when state is error and recoverable is true', async () => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.err-recoverable`;
    const { sandbox, recover, start } = makeFakeSandbox({
      name: sandboxId,
      state: 'error',
      recoverable: true,
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);

    const result = await provider.exec({ sandboxId, command: 'echo hi' });

    expect(result.success).toBe(true);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it('calls start() (not recover()) when state is stopped even if recoverable is true', async () => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.stopped-recoverable`;
    const { sandbox, recover, start } = makeFakeSandbox({
      name: sandboxId,
      state: 'stopped',
      recoverable: true,
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);

    const result = await provider.exec({ sandboxId, command: 'echo hi' });

    expect(result.success).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
  });

  it.each([false, undefined])(
    'deletes sandbox and throws SandboxNotAvailableError when state is error and recoverable is %s',
    async recoverable => {
      const { provider, client } = makeProvider();
      const sandboxId = `${TENANT}.err-unrecoverable-${String(recoverable)}`;
      const { sandbox, recover, start } = makeFakeSandbox({
        name: sandboxId,
        state: 'error',
        ...(recoverable !== undefined ? { recoverable } : {}),
      });
      jest.spyOn(client, 'get').mockResolvedValue(sandbox);
      const deleteSpy = jest.spyOn(client, 'delete').mockResolvedValue(undefined);

      await expect(provider.exec({ sandboxId, command: 'echo hi' })).rejects.toBeInstanceOf(SandboxErrorNotRecoverable);

      expect(deleteSpy).toHaveBeenCalledWith(sandbox);
      expect(recover).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    },
  );

  it('does not call recover() or start() when state is build_failed', async () => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.build-failed`;
    const { sandbox, recover, start } = makeFakeSandbox({
      name: sandboxId,
      state: 'build_failed',
      recoverable: false,
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);

    const result = await provider.exec({ sandboxId, command: 'echo hi' });

    expect(result.success).toBe(false);
    expect(recover).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it.each(['destroying', 'destroyed'])(
    'throws SandboxNotAvailableError without calling recover() or start() when state is %s',
    async state => {
      const { provider, client } = makeProvider();
      const sandboxId = `${TENANT}.${state}`;
      const { sandbox, recover, start } = makeFakeSandbox({
        name: sandboxId,
        state,
      });
      jest.spyOn(client, 'get').mockResolvedValue(sandbox);

      await expect(provider.exec({ sandboxId, command: 'echo hi' })).rejects.toBeInstanceOf(SandboxNotAvailableError);

      expect(recover).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    },
  );

  it('propagates SandboxNotAvailableError during hot-path recovery when cached sandbox enters unrecoverable error', async () => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.hot-unrecoverable`;
    const executeCommand = jest.fn().mockRejectedValueOnce(new DaytonaError('sandbox stopped', 400));
    const { sandbox, recover, start, refreshData } = makeFakeSandbox({
      name: sandboxId,
      state: 'started',
      recoverable: false,
      executeCommand,
    });
    refreshData.mockImplementation(() => {
      Object.assign(sandbox, { state: 'error', recoverable: false });
      return Promise.resolve();
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);
    const deleteSpy = jest.spyOn(client, 'delete').mockResolvedValue(undefined);

    await expect(provider.exec({ sandboxId, command: 'echo hi' })).rejects.toBeInstanceOf(SandboxErrorNotRecoverable);

    expect(deleteSpy).toHaveBeenCalledWith(sandbox);
    expect(recover).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it.each(['starting', 'creating', 'restoring', 'resuming'])(
    'waits via waitUntilStarted() without calling start() or recover() when state is %s',
    async state => {
      const { provider, client } = makeProvider();
      const sandboxId = `${TENANT}.${state}`;
      const { sandbox, recover, start, waitUntilStarted } = makeFakeSandbox({
        name: sandboxId,
        state,
      });
      jest.spyOn(client, 'get').mockResolvedValue(sandbox);

      const result = await provider.exec({ sandboxId, command: 'echo hi' });

      expect(result.success).toBe(true);
      expect(waitUntilStarted).toHaveBeenCalledTimes(1);
      expect(start).not.toHaveBeenCalled();
      expect(recover).not.toHaveBeenCalled();
    },
  );

  it('fails when waitUntilStarted() rejects for a starting sandbox', async () => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.starting-timeout`;
    const { sandbox, start, recover, executeCommand } = makeFakeSandbox({
      name: sandboxId,
      state: 'starting',
      waitUntilStarted: jest.fn().mockRejectedValue(new Error('timed out')),
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);

    const result = await provider.exec({ sandboxId, command: 'echo hi' });

    expect(result.success).toBe(false);
    expect(executeCommand).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(recover).not.toHaveBeenCalled();
  });

  it.each(['paused', 'archived'])('calls start() when state is %s', async state => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.${state}`;
    const { sandbox, recover, start, waitUntilStarted } = makeFakeSandbox({
      name: sandboxId,
      state,
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);

    const result = await provider.exec({ sandboxId, command: 'echo hi' });

    expect(result.success).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
    expect(waitUntilStarted).not.toHaveBeenCalled();
  });

  it.each(['stopping', 'unknown'])(
    'fails without calling recover(), start(), or waitUntilStarted() when state is %s',
    async state => {
      const { provider, client } = makeProvider();
      const sandboxId = `${TENANT}.${state}`;
      const { sandbox, recover, start, waitUntilStarted, executeCommand } = makeFakeSandbox({
        name: sandboxId,
        state,
      });
      jest.spyOn(client, 'get').mockResolvedValue(sandbox);

      const result = await provider.exec({ sandboxId, command: 'echo hi' });

      expect(result.success).toBe(false);
      expect(executeCommand).not.toHaveBeenCalled();
      expect(recover).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      expect(waitUntilStarted).not.toHaveBeenCalled();
    },
  );
});
