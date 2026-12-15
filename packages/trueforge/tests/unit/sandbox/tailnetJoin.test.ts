import type { ExecResult, SandboxReadyContext } from '@truefoundry/trueforge-core/core';
import { createLogger } from 'winston';
import type { SandboxTailscaleConfig } from '../../../src/config';
import { createTailnetJoinHook } from '../../../src/sandbox/tailnetJoin';

const logger = createLogger({ silent: true });

const config: SandboxTailscaleConfig = {
  oauthClientId: 'client-id',
  oauthClientSecret: 'client-secret-value',
  tags: ['tag:sandbox'],
  keyTtlSeconds: 300,
};

const AUTH_KEY = 'tskey-auth-test-secret';

let sandboxCounter = 0;

// The hook rate-limits mints per sandbox in module state, so every test uses its own sandbox id.
function nextSandboxId(): string {
  sandboxCounter += 1;
  return `tenant.00000000-0000-0000-0000-${String(sandboxCounter).padStart(12, '0')}`;
}

function execResult({ exitCode, result }: { exitCode: number; result: string }): ExecResult {
  return { success: true, response: { exitCode, result } };
}

function makeContext({
  probeState,
  joinExitCode = 0,
  egressRestricted = false,
}: {
  probeState: string | undefined;
  joinExitCode?: number;
  egressRestricted?: boolean;
}) {
  const exec = jest.fn(({ command }: { command: string; timeoutSeconds: number }) => {
    if (command.includes('tailscale status')) {
      return Promise.resolve(
        probeState === undefined
          ? execResult({ exitCode: 1, result: '' })
          : execResult({ exitCode: 0, result: `${probeState}\n` }),
      );
    }
    return Promise.resolve(execResult({ exitCode: joinExitCode, result: '' }));
  });
  const uploadFile = jest.fn((_params: { remotePath: string; content: Buffer }) => Promise.resolve());
  const deleteFile = jest.fn((_params: { remotePath: string }) => Promise.resolve());
  const ctx: SandboxReadyContext = {
    sandboxId: nextSandboxId(),
    reason: 'created',
    egressRestricted,
    exec,
    uploadFile,
    deleteFile,
  };
  return { ctx, exec, uploadFile, deleteFile };
}

function mockTailscaleApi({ tokenStatus = 200, keyStatus = 200 }: { tokenStatus?: number; keyStatus?: number } = {}) {
  return jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'access-token' }), { status: tokenStatus }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ key: AUTH_KEY }), { status: keyStatus }));
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('createTailnetJoinHook', () => {
  it('skips sandboxes with restricted egress', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const { ctx, exec } = makeContext({ probeState: 'NeedsLogin', egressRestricted: true });

    await createTailnetJoinHook({ config, logger })(ctx);

    expect(exec).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not mint when the sandbox is already on the tailnet', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const { ctx, uploadFile } = makeContext({ probeState: 'Running' });

    await createTailnetJoinHook({ config, logger })(ctx);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it('does not mint when tailscaled never settles', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const { ctx } = makeContext({ probeState: undefined });

    await createTailnetJoinHook({ config, logger })(ctx);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('mints a single-use ephemeral key and joins with it as a file', async () => {
    const fetchSpy = mockTailscaleApi();
    const { ctx, exec, uploadFile, deleteFile } = makeContext({ probeState: 'NeedsLogin' });

    await createTailnetJoinHook({ config, logger })(ctx);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [tokenUrl, tokenInit] = fetchSpy.mock.calls[0] ?? [];
    expect(String(tokenUrl)).toBe('https://api.tailscale.com/api/v2/oauth/token');
    const tokenBody = new URLSearchParams(String(tokenInit?.body));
    expect(tokenBody.get('grant_type')).toBe('client_credentials');
    expect(tokenBody.get('client_id')).toBe('client-id');

    const [keyUrl, keyInit] = fetchSpy.mock.calls[1] ?? [];
    expect(String(keyUrl)).toBe('https://api.tailscale.com/api/v2/tailnet/-/keys');
    const keyBody: unknown = JSON.parse(String(keyInit?.body));
    expect(keyBody).toMatchObject({
      capabilities: { devices: { create: { reusable: false, ephemeral: true, preauthorized: true, tags: ['tag:sandbox'] } } },
      expirySeconds: 300,
    });

    const uploaded = uploadFile.mock.calls[0]?.[0];
    expect(uploaded?.remotePath).toMatch(/^\/var\/run\/tailscale\/authkey-[0-9a-f-]+$/);
    expect(uploaded?.content.toString('utf8')).toBe(AUTH_KEY);

    const joinCommand = exec.mock.calls.map(([params]) => params.command).find(c => c.includes('tailscale up'));
    expect(joinCommand).toContain(`--auth-key=file:${uploaded?.remotePath ?? ''}`);
    expect(joinCommand).toContain('--advertise-tags=tag:sandbox');
    expect(exec.mock.calls.some(([params]) => params.command.includes(AUTH_KEY))).toBe(false);
    expect(deleteFile).toHaveBeenCalledWith({ remotePath: uploaded?.remotePath });
  });

  it('mints at most once per sandbox within the rate-limit window', async () => {
    const fetchSpy = mockTailscaleApi();
    const { ctx } = makeContext({ probeState: 'NeedsLogin' });
    const hook = createTailnetJoinHook({ config, logger });

    await hook(ctx);
    await hook(ctx);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('reports a failed token request by status only', async () => {
    mockTailscaleApi({ tokenStatus: 401 });
    const { ctx, uploadFile } = makeContext({ probeState: 'NeedsLogin' });

    const run = createTailnetJoinHook({ config, logger })(ctx);

    await expect(run).rejects.toThrow('Tailscale OAuth token request failed (401)');
    await expect(run).rejects.not.toThrow(config.oauthClientSecret);
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it('deletes the key file when tailscale up fails', async () => {
    mockTailscaleApi();
    const { ctx, deleteFile } = makeContext({ probeState: 'NeedsLogin', joinExitCode: 1 });

    await expect(createTailnetJoinHook({ config, logger })(ctx)).rejects.toThrow('tailscale up exited with code 1');
    expect(deleteFile).toHaveBeenCalledTimes(1);
  });
});
