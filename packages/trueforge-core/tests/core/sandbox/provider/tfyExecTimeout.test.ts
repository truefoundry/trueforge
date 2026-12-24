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
const TIMEOUT_SECONDS = 30;

function makeProvider(): TFYSandboxProvider {
  return new TFYSandboxProvider({
    serverUrl: SERVER_URL,
    natsBridgeUrl: 'ws://nats.example',
    apiKey: 'sandbox-token',
    tenantName: 'acme',
    fileMaxBytesForDownload: 1024,
    logger: makeSilentLogger(),
  });
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

// The first exec resolves the sandbox working directory, so it always succeeds.
function pwdResponse(): Response {
  return jsonResponse({ success: true, response: { exitCode: 0, result: '/workspace\n/usr/bin' } });
}

function abortError(): Error {
  return Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
}

// Replies to the command after `runSeconds` of fake time, as the server does when it stops a command.
function replyAfter({ runSeconds, body }: { runSeconds: number; body: unknown }): void {
  let nowMs = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => nowMs);
  jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(pwdResponse())
    .mockImplementationOnce(() => {
      nowMs += runSeconds * 1000;
      return Promise.resolve(jsonResponse(body));
    });
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('TFYSandboxProvider.exec timeouts', () => {
  it('sends the sandbox API token on /exec', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(pwdResponse())
      .mockResolvedValueOnce(jsonResponse({ success: true, response: { exitCode: 0, result: 'ok' } }));

    await makeProvider().exec({ sandboxId: SANDBOX_ID, command: 'true' });

    expect(fetchMock.mock.calls[1]?.[1]?.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer sandbox-token',
    });
  });

  it('records a sandbox exec timeout when the client abort timer fires', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(pwdResponse()).mockRejectedValueOnce(abortError());

    const result = await makeProvider().exec({
      sandboxId: SANDBOX_ID,
      command: 'sleep 999',
      timeoutSeconds: TIMEOUT_SECONDS,
    });

    expect(mockMetrics.recordSandboxInterruption).toHaveBeenCalledTimes(1);
    expect(mockMetrics.recordSandboxInterruption).toHaveBeenCalledWith({ reason: 'exec_timeout' });
    expect(result).toEqual({
      success: false,
      error: `Sandbox exec to ${SERVER_URL}/exec timed out after ${String(TIMEOUT_SECONDS)}s`,
    });
  });

  it.each([
    ['an error reply', { success: false, error: 'command timed out' }],
    ['a non-zero exit', { success: true, response: { exitCode: 137, result: '' } }],
  ])('records a timeout the server enforced when it answers with %s after the full limit', async (_name, body) => {
    replyAfter({ runSeconds: TIMEOUT_SECONDS + 1, body });

    await makeProvider().exec({ sandboxId: SANDBOX_ID, command: 'sleep 999', timeoutSeconds: TIMEOUT_SECONDS });

    expect(mockMetrics.recordSandboxInterruption).toHaveBeenCalledTimes(1);
    expect(mockMetrics.recordSandboxInterruption).toHaveBeenCalledWith({ reason: 'exec_timeout' });
  });

  it('does not record a command that failed well before the limit', async () => {
    replyAfter({ runSeconds: 1, body: { success: true, response: { exitCode: 2, result: 'no such file' } } });

    await makeProvider().exec({ sandboxId: SANDBOX_ID, command: 'cat missing', timeoutSeconds: TIMEOUT_SECONDS });

    expect(mockMetrics.recordSandboxInterruption).not.toHaveBeenCalled();
  });

  it('does not record a long command that finished successfully', async () => {
    replyAfter({ runSeconds: TIMEOUT_SECONDS + 1, body: { success: true, response: { exitCode: 0, result: 'done' } } });

    await makeProvider().exec({ sandboxId: SANDBOX_ID, command: 'make', timeoutSeconds: TIMEOUT_SECONDS });

    expect(mockMetrics.recordSandboxInterruption).not.toHaveBeenCalled();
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
