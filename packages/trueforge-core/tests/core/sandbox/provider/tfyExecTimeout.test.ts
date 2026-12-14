import { TFYSandboxProvider } from '../../../../src/core/sandbox/provider/TFYSandboxProvider';
import { makeSilentLogger } from '../../harnessMocks';

const mockMetrics = {
  recordSandboxInterruption: jest.fn(),
};

jest.mock('../../../../src/core/observability/operationMetrics', () => ({
  ...jest.requireActual('../../../../src/core/observability/operationMetrics'),
  getOperationMetrics: () => mockMetrics,
}));

const SERVER_URL = 'http://sandbox.example';
const SANDBOX_ID = 'acme.00000000-0000-0000-0000-000000000001';

function makeProvider(): TFYSandboxProvider {
  return new TFYSandboxProvider({
    serverUrl: SERVER_URL,
    natsBridgeUrl: 'ws://nats.example',
    tenantName: 'acme',
    fileMaxBytesForDownload: 1024,
    logger: makeSilentLogger(),
  });
}

// The first exec resolves the sandbox working directory, so it always succeeds.
function pwdResponse(): Response {
  return new Response(JSON.stringify({ success: true, response: { exitCode: 0, result: '/workspace\n/usr/bin' } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function abortError(): Error {
  return Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('TFYSandboxProvider.exec timeouts', () => {
  it('records a sandbox exec timeout when the client abort timer fires', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(pwdResponse()).mockRejectedValueOnce(abortError());

    const result = await makeProvider().exec({ sandboxId: SANDBOX_ID, command: 'sleep 999', timeoutSeconds: 30 });

    expect(mockMetrics.recordSandboxInterruption).toHaveBeenCalledTimes(1);
    expect(mockMetrics.recordSandboxInterruption).toHaveBeenCalledWith({ reason: 'exec_timeout' });
    expect(result).toEqual({
      success: false,
      error: `Sandbox exec to ${SERVER_URL}/exec timed out after 30s`,
    });
  });

  it('does not record a timeout for a network failure', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(pwdResponse())
      .mockRejectedValueOnce(new TypeError('fetch failed'));

    const result = await makeProvider().exec({ sandboxId: SANDBOX_ID, command: 'ls' });

    expect(mockMetrics.recordSandboxInterruption).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
  });
});
