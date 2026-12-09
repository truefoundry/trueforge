import {
  configureOperationMetrics,
  observeE2bSandboxOperation,
  type OperationMetrics,
} from '../../../src/core/observability/operationMetrics';

const noop = (): void => undefined;

function recorder(): { metrics: OperationMetrics; recordE2bSandboxOperation: jest.Mock } {
  const recordE2bSandboxOperation = jest.fn();
  const metrics: OperationMetrics = {
    recordOutboundHttpRequest: noop,
    recordOutboundHttpRetry: noop,
    recordLlmRequest: noop,
    recordLlmTimeToFirstToken: noop,
    recordLlmStreamError: noop,
    recordMcpConnect: noop,
    recordMcpOperation: noop,
    recordMcpSessionRetry: noop,
    recordMcpDisconnect: noop,
    recordHarnessLimit: noop,
    recordToolCall: noop,
    recordActiveThreads: noop,
    recordTurnDuration: noop,
    recordActiveTurns: noop,
    recordTurnTimeout: noop,
    recordTurnSseDisconnect: noop,
    recordTurnPersistError: noop,
    recordParallelWebRequest: noop,
    recordParallelWebPartialErrors: noop,
    recordServiceFoundryRequest: noop,
    recordPostgresQuery: noop,
    recordE2bSandboxOperation,
  };
  return { metrics, recordE2bSandboxOperation };
}

describe('observeE2bSandboxOperation', () => {
  afterEach(() => {
    configureOperationMetrics(undefined);
  });

  it('records a success outcome and returns the result', async () => {
    const { metrics, recordE2bSandboxOperation } = recorder();
    configureOperationMetrics(metrics);

    await expect(observeE2bSandboxOperation({ operation: 'upload', run: () => Promise.resolve(7) })).resolves.toBe(7);

    expect(recordE2bSandboxOperation).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'upload', outcome: 'success' }),
    );
  });

  it('records an error outcome and rethrows', async () => {
    const { metrics, recordE2bSandboxOperation } = recorder();
    configureOperationMetrics(metrics);

    await expect(
      observeE2bSandboxOperation({ operation: 'create', run: () => Promise.reject(new Error('boom')) }),
    ).rejects.toThrow('boom');

    expect(recordE2bSandboxOperation).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'create', outcome: 'error' }),
    );
  });

  it('lets the caller classify a returned failure as an error', async () => {
    const { metrics, recordE2bSandboxOperation } = recorder();
    configureOperationMetrics(metrics);

    await observeE2bSandboxOperation({
      operation: 'exec',
      run: () => Promise.resolve({ success: false }),
      outcomeOf: result => (result.success ? 'success' : 'error'),
    });

    expect(recordE2bSandboxOperation).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'exec', outcome: 'error' }),
    );
  });

  it('runs untimed when no recorder is installed', async () => {
    await expect(observeE2bSandboxOperation({ operation: 'build', run: () => Promise.resolve('ok') })).resolves.toBe(
      'ok',
    );
  });
});
