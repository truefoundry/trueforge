import { Daytona, DaytonaError, DaytonaProcessExecutionTimeoutError, Sandbox } from '@daytona/sdk';
import { DaytonaSandboxProvider } from '../../../../src/core/sandbox/provider/DaytonaProvider';
import { makeSilentLogger } from '../../harnessMocks';

const mockMetrics = {
  recordSandboxInterruption: jest.fn(),
};

jest.mock('../../../../src/core/observability/operationMetrics', () => ({
  ...jest.requireActual('../../../../src/core/observability/operationMetrics'),
  getOperationMetrics: () => mockMetrics,
}));

const SANDBOX_ID = 'test-tenant.00000000-0000-0000-0000-000000000001';

// The sandbox is only exercised through `process.executeCommand`, so the rest of the SDK object stays unbuilt.
function makeSandbox(executeCommand: jest.Mock): Sandbox {
  return Object.assign(Object.create(Sandbox.prototype), {
    name: SANDBOX_ID,
    state: 'started',
    refreshData: jest.fn().mockResolvedValue(undefined),
    process: { executeCommand },
  });
}

function makeProvider(sandbox: Sandbox): DaytonaSandboxProvider {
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
    logger: makeSilentLogger(),
  });
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('DaytonaSandboxProvider.exec timeouts', () => {
  it('records a sandbox exec timeout when Daytona reports the command exceeded its limit', async () => {
    const executeCommand = jest.fn().mockRejectedValue(new DaytonaProcessExecutionTimeoutError('command timed out'));

    const result = await makeProvider(makeSandbox(executeCommand)).exec({
      sandboxId: SANDBOX_ID,
      command: 'sleep 999',
      timeoutSeconds: 5,
    });

    expect(mockMetrics.recordSandboxInterruption).toHaveBeenCalledTimes(1);
    expect(mockMetrics.recordSandboxInterruption).toHaveBeenCalledWith({ reason: 'exec_timeout' });
    expect(result).toEqual({ success: false, error: 'command timed out', execDurationMs: expect.any(Number) });
  });

  it('does not record other exec failures', async () => {
    const executeCommand = jest.fn().mockRejectedValue(new DaytonaError('boom', 500));

    const result = await makeProvider(makeSandbox(executeCommand)).exec({ sandboxId: SANDBOX_ID, command: 'ls' });

    expect(mockMetrics.recordSandboxInterruption).not.toHaveBeenCalled();
    expect(result).toEqual({ success: false, error: 'boom', execDurationMs: expect.any(Number) });
  });
});
