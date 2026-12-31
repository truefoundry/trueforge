import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import { constants as osConstants, tmpdir } from 'node:os';
import { runSupervisorSession } from '../../../../../src/sandbox/local/core/hostRun';

describe('runSupervisorSession', () => {
  const sandboxRootPath = tmpdir();
  const baseParams = {
    sandboxRootPath,
    command: 'noop',
    shell: '/bin/sh',
    platform: (process.platform === 'darwin' ? 'darwin' : 'linux') as 'darwin' | 'linux',
    timeoutMs: 5000,
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function mockWrapArgv(argv: string[]): jest.SpyInstance {
    jest.spyOn(SandboxManager, 'cleanupAfterCommand').mockImplementation(() => undefined);
    return jest
      .spyOn(SandboxManager, 'wrapWithSandboxArgv')
      .mockResolvedValue({ argv } as Awaited<ReturnType<typeof SandboxManager.wrapWithSandboxArgv>>);
  }

  it('returns 128 + signal number when child is killed by a signal', async () => {
    mockWrapArgv(['/bin/sh', '-c', 'kill -9 $$']);

    const result = await runSupervisorSession(baseParams);

    expect(result.timedOut).toBe(false);
    expect(result.exitCode).toBe(128 + osConstants.signals.SIGKILL);
  });

  it('enforces timeoutMs without deadlocking when large stdin is unread', async () => {
    mockWrapArgv([process.execPath, '-e', 'setTimeout(() => {}, 5000)']);

    const startedAt = Date.now();
    const result = await runSupervisorSession({
      ...baseParams,
      stdin: Buffer.alloc(256 * 1024, 65),
      timeoutMs: 250,
    });
    const elapsedMs = Date.now() - startedAt;

    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBe(1);
    expect(elapsedMs).toBeLessThan(3000);
  });

  it('rejects cleanly on spawn ENOENT when stdin is provided', async () => {
    const cleanupSpy = jest.spyOn(SandboxManager, 'cleanupAfterCommand').mockImplementation(() => undefined);
    jest
      .spyOn(SandboxManager, 'wrapWithSandboxArgv')
      .mockResolvedValue({ argv: ['/nonexistent/trueforge-missing-binary'] } as Awaited<
        ReturnType<typeof SandboxManager.wrapWithSandboxArgv>
      >);

    await expect(
      runSupervisorSession({
        ...baseParams,
        stdin: Buffer.from('abc'),
      }),
    ).rejects.toMatchObject({ code: 'ENOENT' });

    expect(cleanupSpy).toHaveBeenCalledTimes(1);
  });

  it('decodes multi-byte UTF-8 characters split across stdout chunks', async () => {
    mockWrapArgv([
      process.execPath,
      '-e',
      [
        'const buf = Buffer.from("你好", "utf8");',
        'process.stdout.write(buf.subarray(0, 2), () => {',
        '  setTimeout(() => process.stdout.write(buf.subarray(2)), 20);',
        '});',
      ].join(' '),
    ]);

    const result = await runSupervisorSession(baseParams);

    expect(result.exitCode).toBe(0);
    expect(result.stdoutText).toBe('你好');
  });
});
