import { Daytona, DaytonaError, type Sandbox } from '@daytona/sdk';
import { DaytonaSandboxProvider } from '../../../../src/core/sandbox/provider/DaytonaProvider';
import { SandboxNotAvailableError } from '../../../../src/core/sandbox/SandboxErrors';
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
  /** State the sandbox reports once a wait resolves. Defaults to `started`. */
  stateAfterWait?: string;
  executeCommand?: jest.Mock;
}): {
  sandbox: Sandbox;
  recover: jest.Mock;
  start: jest.Mock;
  refreshData: jest.Mock;
  waitUntilStarted: jest.Mock;
  waitUntilStopped: jest.Mock;
  executeCommand: jest.Mock;
} {
  const recover = jest.fn().mockResolvedValue(undefined);
  const start = jest.fn().mockResolvedValue(undefined);
  const refreshData = jest.fn().mockResolvedValue(undefined);
  const settledState = overrides.stateAfterWait ?? 'started';
  const waitUntilStarted = jest.fn().mockImplementation(() => {
    Object.assign(sandbox, { state: settledState });
    return Promise.resolve();
  });
  const waitUntilStopped = jest.fn().mockImplementation(() => {
    Object.assign(sandbox, { state: settledState });
    return Promise.resolve();
  });
  const executeCommand = overrides.executeCommand ?? jest.fn().mockResolvedValue({ exitCode: 0, result: 'ok' });

  const sandbox: Sandbox = Object.assign(Object.create(null), {
    name: overrides.name,
    state: overrides.state,
    recoverable: overrides.recoverable,
    recover,
    start,
    refreshData,
    waitUntilStarted,
    waitUntilStopped,
    process: { executeCommand },
  });

  return { sandbox, recover, start, refreshData, waitUntilStarted, waitUntilStopped, executeCommand };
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

  it('deletes sandbox and throws SandboxNotAvailableError when state is error and recoverable is false', async () => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.err-unrecoverable`;
    const { sandbox, recover, start } = makeFakeSandbox({
      name: sandboxId,
      state: 'error',
      recoverable: false,
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);
    const deleteSpy = jest.spyOn(client, 'delete').mockResolvedValue(undefined);

    await expect(provider.exec({ sandboxId, command: 'echo hi' })).rejects.toBeInstanceOf(SandboxNotAvailableError);

    expect(deleteSpy).toHaveBeenCalledWith(sandbox);
    expect(recover).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it.each(['creating', 'pulling_snapshot', 'building_snapshot', 'pending_build', 'starting', 'restoring', 'resuming'])(
    'waits for the sandbox to start instead of calling start() when state is %s',
    async state => {
      const { provider, client } = makeProvider();
      const sandboxId = `${TENANT}.${state}`;
      const { sandbox, recover, start, waitUntilStarted } = makeFakeSandbox({ name: sandboxId, state });
      jest.spyOn(client, 'get').mockResolvedValue(sandbox);

      const result = await provider.exec({ sandboxId, command: 'echo hi' });

      expect(result.success).toBe(true);
      expect(waitUntilStarted).toHaveBeenCalledTimes(1);
      expect(start).not.toHaveBeenCalled();
      expect(recover).not.toHaveBeenCalled();
    },
  );

  it('waits for stopping to finish and then starts the sandbox', async () => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.stopping`;
    const { sandbox, start, waitUntilStopped } = makeFakeSandbox({
      name: sandboxId,
      state: 'stopping',
      stateAfterWait: 'stopped',
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);

    const result = await provider.exec({ sandboxId, command: 'echo hi' });

    expect(result.success).toBe(true);
    expect(waitUntilStopped).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('throws SandboxNotAvailableError when stopping finishes in destroyed', async () => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.stopping-destroyed`;
    const { sandbox, start, waitUntilStopped } = makeFakeSandbox({
      name: sandboxId,
      state: 'stopping',
      stateAfterWait: 'destroyed',
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);

    await expect(provider.exec({ sandboxId, command: 'echo hi' })).rejects.toBeInstanceOf(SandboxNotAvailableError);

    expect(waitUntilStopped).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    ['pausing', 'paused'],
    ['archiving', 'archived'],
    ['resizing', 'stopped'],
    ['snapshotting', 'stopped'],
  ])('polls %s until it settles to %s and then starts the sandbox', async (initialState, settledState) => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.${initialState}-${settledState}`;
    const { sandbox, start, refreshData, waitUntilStopped } = makeFakeSandbox({
      name: sandboxId,
      state: initialState,
    });
    refreshData.mockImplementation(() => {
      Object.assign(sandbox, { state: settledState });
      return Promise.resolve();
    });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);

    const result = await provider.exec({ sandboxId, command: 'echo hi' });

    expect(result.success).toBe(true);
    expect(refreshData).toHaveBeenCalledTimes(1);
    expect(waitUntilStopped).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it.each(['resizing', 'snapshotting', 'forking'])(
    'polls %s until it settles back to started without calling start()',
    async state => {
      const { provider, client } = makeProvider();
      const sandboxId = `${TENANT}.${state}-started`;
      const { sandbox, start, refreshData } = makeFakeSandbox({ name: sandboxId, state });
      refreshData.mockImplementation(() => {
        Object.assign(sandbox, { state: 'started' });
        return Promise.resolve();
      });
      jest.spyOn(client, 'get').mockResolvedValue(sandbox);

      const result = await provider.exec({ sandboxId, command: 'echo hi' });

      expect(result.success).toBe(true);
      expect(refreshData).toHaveBeenCalledTimes(1);
      expect(start).not.toHaveBeenCalled();
    },
  );

  it.each(['paused', 'archived'])('starts a sandbox in state %s', async state => {
    const { provider, client } = makeProvider();
    const sandboxId = `${TENANT}.${state}`;
    const { sandbox, start, waitUntilStarted } = makeFakeSandbox({ name: sandboxId, state });
    jest.spyOn(client, 'get').mockResolvedValue(sandbox);

    const result = await provider.exec({ sandboxId, command: 'echo hi' });

    expect(result.success).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(waitUntilStarted).not.toHaveBeenCalled();
  });

  it.each(['destroying', 'destroyed'])(
    'throws SandboxNotAvailableError without starting when state is %s',
    async state => {
      const { provider, client } = makeProvider();
      const sandboxId = `${TENANT}.${state}`;
      const { sandbox, start, recover, waitUntilStopped } = makeFakeSandbox({ name: sandboxId, state });
      jest.spyOn(client, 'get').mockResolvedValue(sandbox);

      await expect(provider.exec({ sandboxId, command: 'echo hi' })).rejects.toBeInstanceOf(SandboxNotAvailableError);

      expect(waitUntilStopped).toHaveBeenCalledTimes(state === 'destroying' ? 1 : 0);
      expect(start).not.toHaveBeenCalled();
      expect(recover).not.toHaveBeenCalled();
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

    await expect(provider.exec({ sandboxId, command: 'echo hi' })).rejects.toBeInstanceOf(SandboxNotAvailableError);

    expect(deleteSpy).toHaveBeenCalledWith(sandbox);
    expect(recover).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });
});
