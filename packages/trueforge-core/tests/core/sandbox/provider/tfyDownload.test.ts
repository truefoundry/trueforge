import { TFYSandboxProvider } from '../../../../src/core/sandbox/provider/TFYSandboxProvider';
import { makeSilentLogger } from '../../harnessMocks';

const SERVER_URL = 'http://sandbox.example';
const SANDBOX_ID = 'acme.00000000-0000-0000-0000-000000000001';

function makeProvider(fileMaxBytesForDownload = 1024): TFYSandboxProvider {
  return new TFYSandboxProvider({
    serverUrl: SERVER_URL,
    natsBridgeUrl: 'ws://nats.example',
    apiKey: 'sandbox-token',
    tenantName: 'acme',
    fileMaxBytesForDownload,
    logger: makeSilentLogger(),
  });
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('TFYSandboxProvider.downloadFile', () => {
  it('GETs /files/download with the sandbox API token', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    const payload = Buffer.from([0x00, 0xff, 0x0a]);
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(payload, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'content-length': String(payload.byteLength) },
      }),
    );

    const downloaded = await makeProvider().downloadFile({
      sandboxId: SANDBOX_ID,
      path: 'artifacts/report.bin',
    });

    expect(timeout).toHaveBeenCalledWith(30 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${SERVER_URL}/files/download?sandbox_id=${SANDBOX_ID}&path=artifacts%2Freport.bin`);
    expect(init?.method).toBe('GET');
    expect(init?.headers).toEqual({ Authorization: 'Bearer sandbox-token' });
    expect(init?.signal).toBe(timeout.mock.results[0]?.value);
    expect(Buffer.compare(downloaded, payload)).toBe(0);
  });

  it('maps a missing file to SandboxFileNotFoundError', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, error: 'not found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await expect(makeProvider().downloadFile({ sandboxId: SANDBOX_ID, path: 'missing.bin' })).rejects.toMatchObject({
      name: 'SandboxFileNotFoundError',
    });
  });

  it('maps a directory path to SandboxPathIsDirectoryError', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, error: 'path must be a file within the sandbox directory' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await expect(makeProvider().downloadFile({ sandboxId: SANDBOX_ID, path: 'artifacts' })).rejects.toMatchObject({
      name: 'SandboxPathIsDirectoryError',
    });
  });

  it('rejects a file larger than the download cap before reading the body', async () => {
    const cancel = jest.fn();
    const body = new ReadableStream({
      cancel,
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { 'content-length': '2048' },
      }),
    );

    await expect(makeProvider(1024).downloadFile({ sandboxId: SANDBOX_ID, path: 'big.bin' })).rejects.toMatchObject({
      name: 'SandboxFileTooLargeError',
    });
    expect(cancel).toHaveBeenCalled();
  });

  it('rejects a sandbox that is not owned by the tenant', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch');

    await expect(
      makeProvider().downloadFile({
        sandboxId: 'other.00000000-0000-0000-0000-000000000001',
        path: 'a.txt',
      }),
    ).rejects.toMatchObject({ name: 'SandboxTenantMismatchError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
