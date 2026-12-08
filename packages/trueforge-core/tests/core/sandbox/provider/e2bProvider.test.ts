import {
  CommandExitError,
  E2B,
  FileNotFoundError,
  FileType,
  InvalidArgumentError,
  Sandbox,
  SandboxNotFoundError,
  SecretError,
  SecretNotFoundError,
  ServiceBusyError,
  TemplateBase,
  type TemplateClass,
} from 'e2b';
import { E2BSandboxProvider, resolveE2BCodeModeHost } from '../../../../src/core/sandbox/provider/E2BProvider';
import { createE2BSandboxEnvironment } from '../../../../src/core/sandbox/provider/E2BSandboxEnvironment';
import {
  SandboxCapacityError,
  SandboxFileNotFoundError,
  SandboxNotAvailableError,
  SandboxSecretsUnavailableError,
} from '../../../../src/core/sandbox/SandboxErrors';
import { SANDBOX_IMAGE_URI } from '../../../../src/core/sandbox/sandboxImage';
import { makeSilentLogger } from '../../harnessMocks';

const TENANT = 'acme';
const TENANT_KEY = 'trueforge_tenant_id';
const SANDBOX_TIMEOUT_MS = 600_000;

const ENVIRONMENT = createE2BSandboxEnvironment({
  template_ref: 'trueforge-env-1',
  resources: { cpu: 1, memory: 1, disk: 3 },
});

function streamOf(...chunks: number[][]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new Uint8Array(chunk));
      }
      controller.close();
    },
  });
}

/** Feeds output through the run callbacks, since the provider keeps no output of its own from the SDK. */
function emitOutput(
  run: jest.Mock,
  { stdout, stderr, exitCode, fail }: { stdout: string; stderr: string; exitCode: number; fail?: Error },
): void {
  type Callbacks = { onStdout?: (chunk: string) => void; onStderr?: (chunk: string) => void };
  run.mockImplementation((_command: string, opts: Callbacks) => {
    opts.onStdout?.(stdout);
    opts.onStderr?.(stderr);
    return fail === undefined ? Promise.resolve({ exitCode }) : Promise.reject(fail);
  });
}

interface FakeSandboxCalls {
  run: jest.Mock;
  setTimeout: jest.Mock;
  getInfo: jest.Mock;
  write: jest.Mock;
  makeDir: jest.Mock;
  downloadUrl: jest.Mock;
}

/** Builds a Sandbox whose prototype is the real class so type guards and getters behave. */
function makeSandbox(params: { sandboxId: string; trafficAccessToken?: string }): {
  sandbox: Sandbox;
  calls: FakeSandboxCalls;
} {
  const calls: FakeSandboxCalls = {
    run: jest.fn().mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' }),
    setTimeout: jest.fn().mockResolvedValue(undefined),
    getInfo: jest.fn().mockResolvedValue({ type: FileType.FILE, size: 3 }),
    write: jest.fn().mockResolvedValue(undefined),
    makeDir: jest.fn().mockResolvedValue(true),
    downloadUrl: jest
      .fn()
      .mockImplementation((path: string) =>
        Promise.resolve(`https://49983-${params.sandboxId}.e2b.test/files?path=${path}`),
      ),
  };
  const sandbox = Object.assign(Object.create(Sandbox.prototype), {
    sandboxId: params.sandboxId,
    trafficAccessToken: params.trafficAccessToken,
    downloadUrl: calls.downloadUrl,
    getHost: (port: number) => `${String(port)}-${params.sandboxId}.e2b.test`,
    setTimeout: calls.setTimeout,
    commands: { run: calls.run },
    files: { getInfo: calls.getInfo, write: calls.write, makeDir: calls.makeDir },
  });
  return { sandbox, calls };
}

function makeProvider(client: E2B): E2BSandboxProvider {
  return new E2BSandboxProvider({
    client,
    credentialScope: 'scope-a',
    tenantName: TENANT,
    timeoutMs: 30_000,
    sandboxTimeoutMs: SANDBOX_TIMEOUT_MS,
    fileMaxBytesForDownload: 1024,
    logger: makeSilentLogger(),
  });
}

function makeClient(): E2B {
  return new E2B({ apiKey: 'e2b-test', domain: 'e2b.test' });
}

/** Wires create/getInfo/connect so the provider can create, then restore, one sandbox. */
function wireSandbox(client: E2B, id: string, owner: string | null = TENANT) {
  const fake = makeSandbox({ sandboxId: id, trafficAccessToken: 'traffic-token' });
  const create = jest.spyOn(client.Sandbox, 'create').mockResolvedValue(fake.sandbox);
  jest
    .spyOn(client.Sandbox, 'getInfo')
    .mockResolvedValue(Object.assign(Object.create(null), { metadata: owner === null ? {} : { [TENANT_KEY]: owner } }));
  const connect = jest.spyOn(client.Sandbox, 'connect').mockResolvedValue(fake.sandbox);
  return { ...fake, create, connect };
}

/** `client.Template` is a callable class whose statics are inherited, which `jest.spyOn` cannot wrap. */
function stubListBuilds(client: E2B, builds: { buildId: string; status: string }[]): void {
  Object.defineProperty(client.Template, 'listBuilds', {
    configurable: true,
    value: () => ({ nextItems: () => Promise.resolve(builds) }),
  });
}

/** The download goes through our own fetch (redirects refused), not the SDK's envd client. */
function stubDownload(
  respond: (url: string, init: RequestInit | undefined) => Promise<Response>,
): jest.SpiedFunction<typeof fetch> {
  return jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => respond(String(input), init));
}

function fileResponse(...chunks: number[][]): Response {
  return new Response(streamOf(...chunks), { status: 200 });
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('createE2BSandboxEnvironment', () => {
  it('defaults to the release sandbox image', () => {
    expect(ENVIRONMENT.image_uri).toBe(SANDBOX_IMAGE_URI);
  });

  it('keeps an explicit image override', () => {
    const env = createE2BSandboxEnvironment({
      template_ref: 'x',
      image_uri: 'ubuntu:22.04',
      resources: { cpu: 1, memory: 1, disk: 3 },
    });
    expect(env.image_uri).toBe('ubuntu:22.04');
  });
});

describe('E2BSandboxProvider create', () => {
  it('creates from the environment template with tenant metadata, env vars and a workspace', async () => {
    const client = makeClient();
    const { create, calls } = wireSandbox(client, 'sbx-1');

    const { sandboxId } = await makeProvider(client).createSandbox(
      createE2BSandboxEnvironment({
        template_ref: 'trueforge-env-1',
        resources: { cpu: 1, memory: 1, disk: 3 },
        environment_variables: { FOO: 'bar' },
      }),
    );

    expect(sandboxId).toBe('sbx-1');
    expect(create).toHaveBeenCalledWith(
      'trueforge-env-1',
      expect.objectContaining({
        timeoutMs: SANDBOX_TIMEOUT_MS,
        metadata: { [TENANT_KEY]: TENANT },
        envs: { FOO: 'bar' },
        network: { allowPublicTraffic: false },
      }),
    );
    expect(calls.run).toHaveBeenCalledWith('mkdir -p /home/user/workspace', expect.objectContaining({ user: 'root' }));
  });

  it('denies all egress except the allow list', async () => {
    const client = makeClient();
    const { create } = wireSandbox(client, 'sbx-2');

    await makeProvider(client).createSandbox(
      createE2BSandboxEnvironment({
        template_ref: 't',
        resources: { cpu: 1, memory: 1, disk: 3 },
        networking: { domain_allow_list: 'a.com, b.com' },
      }),
    );

    expect(create.mock.calls[0]?.[1]?.network).toEqual({
      allowPublicTraffic: false,
      denyOut: ['0.0.0.0/0'],
      allowOut: ['a.com', 'b.com'],
    });
  });

  it('keeps deny-all when the allow list parses to nothing', async () => {
    const client = makeClient();
    const { create } = wireSandbox(client, 'sbx-empty');

    await makeProvider(client).createSandbox(
      createE2BSandboxEnvironment({
        template_ref: 't',
        resources: { cpu: 1, memory: 1, disk: 3 },
        networking: { domain_allow_list: ' , ,' },
      }),
    );

    expect(create.mock.calls[0]?.[1]?.network).toEqual({
      allowPublicTraffic: false,
      denyOut: ['0.0.0.0/0'],
      allowOut: [],
    });
  });

  it('gives paused sandboxes a finite retention', async () => {
    const client = makeClient();
    const { create } = wireSandbox(client, 'sbx-retain');

    await makeProvider(client).createSandbox(ENVIRONMENT);

    expect(create.mock.calls[0]?.[1]?.lifecycle).toEqual({
      onTimeout: 'pause',
      autoResume: true,
      pausedRetentionMs: 30 * 24 * 60 * 60 * 1000,
    });
  });

  it('blocks all egress when network_block_all is set', async () => {
    const client = makeClient();
    const { create } = wireSandbox(client, 'sbx-3');

    await makeProvider(client).createSandbox(
      createE2BSandboxEnvironment({
        template_ref: 't',
        resources: { cpu: 1, memory: 1, disk: 3 },
        networking: { network_block_all: true },
      }),
    );

    expect(create.mock.calls[0]?.[1]?.network).toEqual({ allowPublicTraffic: false, denyOut: ['0.0.0.0/0'] });
  });

  it('requires an environment for a fresh sandbox', async () => {
    await expect(makeProvider(makeClient()).createSandbox()).rejects.toThrow(/requires an E2BSandboxEnvironment/);
  });
});

describe('E2BSandboxProvider exec', () => {
  it('defaults cwd, converts seconds to ms, and refreshes the sandbox timeout', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-exec');
    emitOutput(calls.run, { stdout: '1\n', stderr: '', exitCode: 0 });
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    calls.run.mockClear();

    const result = await provider.exec({ sandboxId: 'sbx-exec', command: 'echo 1', timeoutSeconds: 7 });

    expect(result).toEqual({ success: true, response: { exitCode: 0, result: '1\n' } });
    // The deadline must outlast the command, or E2B would pause the sandbox while it runs.
    expect(calls.setTimeout).toHaveBeenCalledWith(SANDBOX_TIMEOUT_MS + 7000);
    expect(calls.run).toHaveBeenCalledWith(
      'echo 1',
      expect.objectContaining({ cwd: '/home/user/workspace', timeoutMs: 7000, user: 'root' }),
    );
  });

  it('uses the provider default timeout when none is passed', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-default');
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    calls.run.mockClear();

    await provider.exec({ sandboxId: 'sbx-default', command: 'true' });

    expect(calls.run).toHaveBeenCalledWith('true', expect.objectContaining({ timeoutMs: 30_000 }));
  });

  it('reports a non-zero exit as a command result, not an infrastructure failure', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-exit');
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    emitOutput(calls.run, {
      stdout: 'out',
      stderr: 'err',
      exitCode: 2,
      fail: new CommandExitError({ exitCode: 2, stdout: undefined, stderr: undefined, error: 'boom' }),
    });

    const result = await provider.exec({ sandboxId: 'sbx-exit', command: 'false' });

    expect(result).toEqual({ success: true, response: { exitCode: 2, result: 'outerr' } });
  });

  it('does not let the SDK retain output and caps what it keeps', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-chatty');
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    emitOutput(calls.run, { stdout: 'a'.repeat(1_048_576), stderr: 'tail', exitCode: 0 });

    const result = await provider.exec({ sandboxId: 'sbx-chatty', command: 'yes' });

    expect(calls.run).toHaveBeenCalledWith('yes', expect.objectContaining({ retainOutput: false }));
    expect(result).toEqual({
      success: true,
      response: { exitCode: 0, result: `${'a'.repeat(1_048_576)}\n[output truncated after 1048576 bytes]` },
    });
  });

  it('maps a vanished sandbox to SandboxNotAvailableError', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-gone');
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    calls.run.mockRejectedValue(new SandboxNotFoundError('gone'));

    await expect(provider.exec({ sandboxId: 'sbx-gone', command: 'ls' })).rejects.toBeInstanceOf(
      SandboxNotAvailableError,
    );
  });
});

describe('E2BSandboxProvider tenant capacity', () => {
  function limitedProvider(client: E2B, max: number): E2BSandboxProvider {
    return new E2BSandboxProvider({
      client,
      credentialScope: 'scope-cap',
      tenantName: TENANT,
      timeoutMs: 30_000,
      sandboxTimeoutMs: SANDBOX_TIMEOUT_MS,
      fileMaxBytesForDownload: 1024,
      maxSandboxesPerTenant: max,
      logger: makeSilentLogger(),
    });
  }

  function stubRunning(client: E2B, count: number) {
    const list = jest.fn().mockReturnValue({
      nextItems: () => Promise.resolve(Array.from({ length: count }, () => ({}))),
    });
    Object.defineProperty(client.Sandbox, 'list', { configurable: true, value: list });
    return list;
  }

  it("refuses a new sandbox once the tenant's running sandboxes reach the limit", async () => {
    const client = makeClient();
    const { create } = wireSandbox(client, 'sbx-cap');
    const list = stubRunning(client, 2);

    await expect(limitedProvider(client, 2).createSandbox(ENVIRONMENT)).rejects.toBeInstanceOf(SandboxCapacityError);

    expect(list).toHaveBeenCalledWith({
      query: { metadata: { [TENANT_KEY]: TENANT }, state: ['running'] },
      limit: 2,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('creates a sandbox while the tenant is under the limit', async () => {
    const client = makeClient();
    const { create } = wireSandbox(client, 'sbx-under');
    stubRunning(client, 1);

    await limitedProvider(client, 2).createSandbox(ENVIRONMENT);

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('does not look anything up when no limit is set', async () => {
    const client = makeClient();
    wireSandbox(client, 'sbx-free');
    const list = stubRunning(client, 99);

    await makeProvider(client).createSandbox(ENVIRONMENT);

    expect(list).not.toHaveBeenCalled();
  });
});

describe('E2BSandboxProvider tenant ownership', () => {
  it("rejects restoring another tenant's sandbox", async () => {
    const client = makeClient();
    const { connect } = wireSandbox(client, 'sbx-other', 'other-tenant');

    const result = makeProvider(client).exec({ sandboxId: 'sbx-other', command: 'ls' });

    await expect(result).resolves.toEqual({
      success: false,
      error: expect.stringMatching(/does not belong to tenant acme/),
    });
    expect(connect).not.toHaveBeenCalled();
  });

  it('rejects a sandbox with no tenant stamp', async () => {
    const client = makeClient();
    const { connect } = wireSandbox(client, 'sbx-unstamped', null);

    await makeProvider(client).exec({ sandboxId: 'sbx-unstamped', command: 'ls' });

    expect(connect).not.toHaveBeenCalled();
  });

  it('connects (resuming if paused) to an owned sandbox', async () => {
    const client = makeClient();
    const { connect } = wireSandbox(client, 'sbx-owned');

    await makeProvider(client).exec({ sandboxId: 'sbx-owned', command: 'ls' });

    expect(connect).toHaveBeenCalledWith('sbx-owned', { timeoutMs: SANDBOX_TIMEOUT_MS });
  });
});

describe('E2BSandboxProvider sandbox cache', () => {
  it('expires a cached sandbox within half the idle timeout so a paused one is resumed', async () => {
    const client = makeClient();
    const { connect } = wireSandbox(client, 'sbx-short');
    const provider = new E2BSandboxProvider({
      client,
      credentialScope: 'scope-a',
      tenantName: TENANT,
      timeoutMs: 30_000,
      sandboxTimeoutMs: 20_000,
      fileMaxBytesForDownload: 1024,
      logger: makeSilentLogger(),
    });
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    await provider.createSandbox(ENVIRONMENT);

    clock.mockReturnValue(now + 5_000);
    await provider.exec({ sandboxId: 'sbx-short', command: 'ls' });
    expect(connect).not.toHaveBeenCalled();

    clock.mockReturnValue(now + 11_000);
    await provider.exec({ sandboxId: 'sbx-short', command: 'ls' });
    expect(connect).toHaveBeenCalledTimes(1);
  });
});

describe('E2BSandboxProvider cache bounds', () => {
  it('caps the number of cached handles, dropping the oldest', async () => {
    const client = makeClient();
    const provider = makeProvider(client);
    const { connect } = wireSandbox(client, 'sbx-first');
    await provider.createSandbox(ENVIRONMENT);
    for (let index = 0; index < 1000; index++) {
      wireSandbox(client, `sbx-fill-${String(index)}`);
      await provider.createSandbox(ENVIRONMENT);
    }

    wireSandbox(client, 'sbx-first');
    await provider.exec({ sandboxId: 'sbx-first', command: 'ls' });

    // Evicted by the cap although unexpired, so it is restored rather than served from memory.
    expect(connect).toHaveBeenCalledWith('sbx-first', expect.anything());
  });
});

describe('E2BSandboxProvider cache scope', () => {
  it('does not serve a cached sandbox to a provider with other credentials', async () => {
    const client = makeClient();
    const { connect } = wireSandbox(client, 'sbx-scope');
    await makeProvider(client).createSandbox(ENVIRONMENT);
    const otherAccount = new E2BSandboxProvider({
      client,
      credentialScope: 'scope-b',
      tenantName: TENANT,
      timeoutMs: 30_000,
      sandboxTimeoutMs: SANDBOX_TIMEOUT_MS,
      fileMaxBytesForDownload: 1024,
      logger: makeSilentLogger(),
    });

    await otherAccount.exec({ sandboxId: 'sbx-scope', command: 'ls' });
    expect(connect).toHaveBeenCalledTimes(1);

    await makeProvider(client).exec({ sandboxId: 'sbx-scope', command: 'ls' });
    expect(connect).toHaveBeenCalledTimes(1);
  });
});

describe('E2BSandboxProvider deleteSandbox', () => {
  /** `client.Sandbox` statics are inherited, so they are defined rather than spied on. */
  function stubKill(client: E2B, kill: jest.Mock): void {
    Object.defineProperty(client.Sandbox, 'kill', { configurable: true, value: kill });
  }

  it('kills a sandbox that belongs to the tenant', async () => {
    const client = makeClient();
    wireSandbox(client, 'sbx-del');
    const kill = jest.fn().mockResolvedValue(true);
    stubKill(client, kill);

    await makeProvider(client).deleteSandbox('sbx-del');

    expect(kill).toHaveBeenCalledWith('sbx-del');
  });

  it('refuses another tenant’s sandbox', async () => {
    const client = makeClient();
    wireSandbox(client, 'sbx-theirs', 'other-tenant');
    const kill = jest.fn();
    stubKill(client, kill);

    await expect(makeProvider(client).deleteSandbox('sbx-theirs')).rejects.toThrow(/does not belong to tenant acme/);
    expect(kill).not.toHaveBeenCalled();
  });

  it('treats an already-gone sandbox as deleted', async () => {
    const client = makeClient();
    jest.spyOn(client.Sandbox, 'getInfo').mockRejectedValue(new SandboxNotFoundError('gone'));
    stubKill(client, jest.fn());

    await expect(makeProvider(client).deleteSandbox('sbx-gone')).resolves.toBeUndefined();
  });
});

describe('E2BSandboxProvider files', () => {
  it('uploads exactly the buffer bytes after creating the parent directory', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-up');
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    // Buffer.from(string) comes from the shared pool, so its ArrayBuffer is larger than the view.
    const content = Buffer.from('csv,data');
    expect(content.buffer.byteLength).toBeGreaterThan(content.byteLength);

    await provider.uploadFile({ sandboxId: 'sbx-up', remotePath: '/opt/tf/uploads/a.csv', content });

    expect(calls.makeDir).toHaveBeenCalledWith('/opt/tf/uploads', expect.anything());
    const written = calls.write.mock.calls[0]?.[1];
    expect(written).toBeInstanceOf(ArrayBuffer);
    expect(Buffer.from(written).toString()).toBe('csv,data');
  });

  it('downloads file bytes', async () => {
    const client = makeClient();
    wireSandbox(client, 'sbx-down');
    const fetchSpy = stubDownload(() => Promise.resolve(fileResponse([1, 2, 3])));
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);

    const bytes = await provider.downloadFile({ sandboxId: 'sbx-down', path: '/home/user/workspace/out.bin' });

    expect(bytes).toEqual(Buffer.from([1, 2, 3]));
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('49983-sbx-down.e2b.test/files'),
      expect.objectContaining({ redirect: 'error', headers: { 'E2B-Traffic-Access-Token': 'traffic-token' } }),
    );
  });

  it('asks for a short-lived signature on the download URL', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-sig');
    stubDownload(() => Promise.resolve(fileResponse([1])));
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);

    await provider.downloadFile({ sandboxId: 'sbx-sig', path: '/a' });

    expect(calls.downloadUrl).toHaveBeenCalledWith('/a', expect.objectContaining({ useSignatureExpiration: 60 }));
  });

  it('falls back to an unexpiring URL when the sandbox has no access token', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-unsecured');
    stubDownload(() => Promise.resolve(fileResponse([1])));
    calls.downloadUrl.mockImplementation((path: string, opts: { useSignatureExpiration?: number }) =>
      opts.useSignatureExpiration === undefined
        ? Promise.resolve(`https://49983-sbx-unsecured.e2b.test/files?path=${path}`)
        : Promise.reject(new InvalidArgumentError('Signature expiration can be used only when sandbox is secured.')),
    );
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);

    await expect(provider.downloadFile({ sandboxId: 'sbx-unsecured', path: '/a' })).resolves.toEqual(Buffer.from([1]));
  });

  it('does not follow a redirect from the sandbox', async () => {
    const client = makeClient();
    wireSandbox(client, 'sbx-redirect');
    stubDownload(() => Promise.reject(new TypeError('fetch failed', { cause: new Error('unexpected redirect') })));
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);

    await expect(provider.downloadFile({ sandboxId: 'sbx-redirect', path: '/r' })).rejects.toThrow(
      /failed or was redirected/,
    );
  });

  it('reports a 404 from the file endpoint as SandboxFileNotFoundError', async () => {
    const client = makeClient();
    wireSandbox(client, 'sbx-404');
    stubDownload(() => Promise.resolve(new Response('not found', { status: 404 })));
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);

    await expect(provider.downloadFile({ sandboxId: 'sbx-404', path: '/gone' })).rejects.toBeInstanceOf(
      SandboxFileNotFoundError,
    );
  });

  it('drops the cached sandbox after a connection failure so the next call reconnects', async () => {
    const client = makeClient();
    const { connect } = wireSandbox(client, 'sbx-evict');
    stubDownload(() => Promise.reject(new TypeError('fetch failed')));
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);

    await expect(provider.downloadFile({ sandboxId: 'sbx-evict', path: '/x' })).rejects.toThrow();
    await provider.exec({ sandboxId: 'sbx-evict', command: 'ls' });

    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('keeps the cached sandbox after a request fault such as a missing file', async () => {
    const client = makeClient();
    const { connect, calls } = wireSandbox(client, 'sbx-keep');
    calls.getInfo.mockRejectedValue(new FileNotFoundError('nope'));
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);

    await expect(provider.downloadFile({ sandboxId: 'sbx-keep', path: '/nope' })).rejects.toThrow();
    await provider.exec({ sandboxId: 'sbx-keep', command: 'ls' });

    expect(connect).not.toHaveBeenCalled();
  });

  it('stops reading a file that is larger than reported, such as through a symlink', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-link');
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    calls.getInfo.mockResolvedValue({ type: FileType.FILE, size: 3 });
    stubDownload(() => Promise.resolve(fileResponse(new Array<number>(700).fill(1), new Array<number>(700).fill(1))));

    await expect(provider.downloadFile({ sandboxId: 'sbx-link', path: '/link' })).rejects.toThrow(/File too large/);
  });

  it('keeps the SDK error as the cause of a sandbox that no longer exists', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-gone');
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    const notFound = new SandboxNotFoundError('gone');
    calls.getInfo.mockRejectedValue(notFound);

    await expect(provider.downloadFile({ sandboxId: 'sbx-gone', path: '/a' })).rejects.toMatchObject({
      cause: notFound,
    });
  });

  it('refreshes the sandbox timeout on download and upload', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-touch');
    stubDownload(() => Promise.resolve(fileResponse([1])));
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    calls.setTimeout.mockClear();

    await provider.downloadFile({ sandboxId: 'sbx-touch', path: '/a' });
    await provider.uploadFile({ sandboxId: 'sbx-touch', remotePath: '/b', content: Buffer.from('x') });

    expect(calls.setTimeout).toHaveBeenCalledTimes(2);
    expect(calls.setTimeout).toHaveBeenCalledWith(SANDBOX_TIMEOUT_MS);
  });

  it('reports a missing file as SandboxFileNotFoundError', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-missing');
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);
    calls.getInfo.mockRejectedValue(new FileNotFoundError('nope'));

    await expect(provider.downloadFile({ sandboxId: 'sbx-missing', path: '/nope' })).rejects.toBeInstanceOf(
      SandboxFileNotFoundError,
    );
  });

  it('refuses a directory and an oversized file', async () => {
    const client = makeClient();
    const { calls } = wireSandbox(client, 'sbx-big');
    const provider = makeProvider(client);
    await provider.createSandbox(ENVIRONMENT);

    calls.getInfo.mockResolvedValue({ type: FileType.DIR, size: 0 });
    await expect(provider.downloadFile({ sandboxId: 'sbx-big', path: '/d' })).rejects.toThrow(/is a directory/);

    calls.getInfo.mockResolvedValue({ type: FileType.FILE, size: 2048 });
    await expect(provider.downloadFile({ sandboxId: 'sbx-big', path: '/f' })).rejects.toThrow(/File too large/);
  });
});

describe('E2BSandboxProvider build', () => {
  it('reports not-started when the template has no builds', async () => {
    const client = makeClient();
    stubListBuilds(client, []);

    const build = await makeProvider(client).getBuildStatus(ENVIRONMENT);

    expect(build.status).toBe('pending');
    expect(build.reason).toBe('Sandbox image build not started.');
  });

  it.each([
    ['ready', 'ready'],
    ['error', 'failed'],
    ['building', 'pending'],
    ['waiting', 'pending'],
  ] as const)('maps the latest E2B build status %s to %s', async (e2bStatus, expected) => {
    const client = makeClient();
    stubListBuilds(client, [{ buildId: 'b1', status: e2bStatus }]);

    const build = await makeProvider(client).getBuildStatus(ENVIRONMENT);

    expect(build.status).toBe(expected);
    expect(build.metadata).toEqual({ build_ref: 'trueforge-env-1', image_uri: SANDBOX_IMAGE_URI });
  });

  it('keeps the in-progress reason for builds that are still running', async () => {
    const client = makeClient();
    stubListBuilds(client, [{ buildId: 'b1', status: 'building' }]);

    const build = await makeProvider(client).getBuildStatus(ENVIRONMENT);

    expect(build.reason).toBe('Sandbox image build in progress (building).');
  });

  it('reports the E2B failure message and step for a failed build', async () => {
    const client = makeClient();
    stubListBuilds(client, [{ buildId: 'b1', status: 'error' }]);
    const getBuildStatus = jest
      .fn()
      .mockResolvedValue({ reason: { message: 'pull access denied', step: 'base image' } });
    Object.defineProperty(client.Template, 'getBuildStatus', { configurable: true, value: getBuildStatus });

    const build = await makeProvider(client).getBuildStatus(ENVIRONMENT);

    expect(build.status).toBe('failed');
    expect(build.reason).toBe('Sandbox image build failed. pull access denied (base image)');
    expect(getBuildStatus).toHaveBeenCalledWith({ templateId: 'trueforge-env-1', buildId: 'b1' });
  });

  it('falls back to a generic failure reason when E2B gives no detail', async () => {
    const client = makeClient();
    stubListBuilds(client, [{ buildId: 'b1', status: 'error' }]);
    Object.defineProperty(client.Template, 'getBuildStatus', {
      configurable: true,
      value: jest.fn().mockRejectedValue(new Error('network')),
    });

    const build = await makeProvider(client).getBuildStatus(ENVIRONMENT);

    expect(build.status).toBe('failed');
    expect(build.reason).toBe('Sandbox image build failed.');
  });
});

describe('E2BSandboxProvider template build', () => {
  /** Runs build() with the SDK's background build stubbed, returning the template it would submit. */
  async function captureBuiltTemplate(environment: typeof ENVIRONMENT) {
    const client = makeClient();
    let submitted: { template: TemplateClass; name: string; options: unknown } | undefined;
    Object.defineProperty(client.Template, 'buildInBackground', {
      configurable: true,
      value: (template: TemplateClass, name: string, options: unknown) => {
        submitted = { template, name, options };
        return Promise.resolve({ buildId: 'b1', templateId: 't1', name, alias: name, tags: [] });
      },
    });
    const build = await makeProvider(client).build(environment);
    if (submitted === undefined) {
      throw new Error('build did not submit a template');
    }
    return { build, ...submitted, definition: JSON.parse(await TemplateBase.toJSON(submitted.template, false)) };
  }

  it('builds from the image with the supervisord entrypoint and a readiness check that needs no extra tools', async () => {
    const { build, name, options, definition } = await captureBuiltTemplate(ENVIRONMENT);

    expect(build.status).toBe('pending');
    expect(name).toBe('trueforge-env-1');
    expect(options).toEqual({ cpuCount: 1, memoryMB: 1024 });
    expect(definition.fromImage).toBe(SANDBOX_IMAGE_URI);
    expect(definition.startCmd).toBe('/usr/bin/supervisord -n');
    // The release image has no `ss`, so a `waitForPort` check would never pass.
    expect(definition.readyCmd).toContain('/dev/tcp/127.0.0.1/4444');
    expect(definition.readyCmd).not.toMatch(/\bss\b/);
  });

  it('layers the build script and rounds resources up to what E2B accepts', async () => {
    const { options, definition } = await captureBuiltTemplate(
      createE2BSandboxEnvironment({
        template_ref: 't',
        resources: { cpu: 1.5, memory: 2, disk: 3 },
        image: { type: 'build', build_script: 'pip install httpx' },
      }),
    );

    expect(options).toEqual({ cpuCount: 2, memoryMB: 2048 });
    expect(JSON.stringify(definition.steps)).toContain('pip install httpx');
  });
});

/** Secret statics are inherited from a shared class, so they are replaced on the client's own subclass. */
function stubSecret(client: E2B, methods: Record<string, jest.Mock>): void {
  for (const [name, mock] of Object.entries(methods)) {
    Object.defineProperty(client.Secret, name, { configurable: true, value: mock });
  }
}

describe('E2BSandboxProvider secrets', () => {
  it('stores a secret and returns its id and name', async () => {
    const client = makeClient();
    const create = jest.fn().mockResolvedValue({ secretId: 'sec_1', name: 'trueforge-abc' });
    stubSecret(client, { create });

    await expect(
      makeProvider(client).createSecret({ name: 'trueforge-abc', value: 'v', description: 'd', hosts: ['x.com'] }),
    ).resolves.toEqual({ id: 'sec_1', name: 'trueforge-abc' });
    expect(create).toHaveBeenCalledWith('trueforge-abc', 'v');
  });

  it('rotates the value only when one is given', async () => {
    const client = makeClient();
    const update = jest.fn().mockResolvedValue({});
    stubSecret(client, { update });
    const provider = makeProvider(client);

    await provider.updateSecret({ secretId: 'sec_1', hosts: ['x.com'] });
    expect(update).not.toHaveBeenCalled();
    await provider.updateSecret({ secretId: 'sec_1', hosts: ['x.com'], value: 'new' });
    expect(update).toHaveBeenCalledWith('sec_1', 'new');
  });

  it.each([new SecretNotFoundError('gone'), new InvalidArgumentError('not an E2B id')])(
    'treats a missing or foreign secret id as already deleted (%s)',
    async error => {
      const client = makeClient();
      stubSecret(client, { destroy: jest.fn().mockRejectedValue(error) });

      await expect(makeProvider(client).deleteSecret({ secretId: 'x' })).resolves.toBeUndefined();
    },
  );

  it('propagates other delete failures', async () => {
    const client = makeClient();
    stubSecret(client, { destroy: jest.fn().mockRejectedValue(new Error('boom')) });

    await expect(makeProvider(client).deleteSecret({ secretId: 'x' })).rejects.toThrow('boom');
  });

  it('reports a deployment without a secrets backend', async () => {
    const client = makeClient();
    stubSecret(client, {
      list: jest.fn().mockReturnValue({
        nextItems: () => Promise.reject(new SecretError('403: Secrets are not available for this team')),
      }),
    });

    const probe = makeProvider(client).assertSecretsAvailable();
    await expect(probe).rejects.toThrow(SandboxSecretsUnavailableError);
    await expect(probe).rejects.toThrow(/does not provide secrets/);
  });

  it('lets transient failures through instead of reporting no secrets', async () => {
    const client = makeClient();
    const busy = new ServiceBusyError('503: busy');
    stubSecret(client, { list: jest.fn().mockReturnValue({ nextItems: () => Promise.reject(busy) }) });

    await expect(makeProvider(client).assertSecretsAvailable()).rejects.toBe(busy);
  });

  it('passes when the secrets backend answers', async () => {
    const client = makeClient();
    stubSecret(client, { list: jest.fn().mockReturnValue({ nextItems: () => Promise.resolve([]) }) });

    await expect(makeProvider(client).assertSecretsAvailable()).resolves.toBeUndefined();
  });

  it('writes each secret into its header for its hosts as a placeholder, never the value', async () => {
    const client = makeClient();
    const { create } = wireSandbox(client, 'sbx-secret');

    await makeProvider(client).createSandbox(
      createE2BSandboxEnvironment({
        template_ref: 't',
        resources: { cpu: 1, memory: 1, disk: 3 },
        networking: {
          secrets: [
            {
              secret_name: 'trueforge-abc',
              hosts: ['api.github.com', '*.github.com'],
              header: 'Authorization',
              prefix: 'Bearer ',
            },
          ],
        },
      }),
    );

    const header = { transform: { headers: { Authorization: 'Bearer ${e2b.secrets.trueforge-abc}' } } };
    expect(create.mock.calls[0]?.[1]?.network).toEqual({
      allowPublicTraffic: false,
      rules: { 'api.github.com': [header], '*.github.com': [header] },
    });
  });
});

describe('resolveE2BCodeModeHost', () => {
  it('returns a wss host with the sandbox-bound traffic token', () => {
    const { sandbox } = makeSandbox({ sandboxId: 'sbx-cm', trafficAccessToken: 'tok' });

    expect(resolveE2BCodeModeHost({ sandbox, port: 4444 })).toEqual({
      url: 'wss://4444-sbx-cm.e2b.test',
      webSocketHeaders: { 'E2B-Traffic-Access-Token': 'tok' },
    });
  });

  it('fails when E2B issued no traffic token', () => {
    const { sandbox } = makeSandbox({ sandboxId: 'sbx-cm2' });

    expect(() => resolveE2BCodeModeHost({ sandbox, port: 4444 })).toThrow(/traffic access token/);
  });
});
