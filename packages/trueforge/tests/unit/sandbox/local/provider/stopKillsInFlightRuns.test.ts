import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from 'winston';
import { runSupervisorSession, type SessionResult } from '../../../../../src/sandbox/local/core/hostRun';
import { LocalSandboxProvider } from '../../../../../src/sandbox/local/provider/LocalSandboxProvider';

jest.mock('../../../../../src/sandbox/local/core/hostRun', () => ({
  ...jest.requireActual('../../../../../src/sandbox/local/core/hostRun'),
  initSrt: jest.fn().mockResolvedValue(undefined),
  runSupervisorSession: jest.fn(),
}));

const describeUnix = process.platform === 'win32' ? describe.skip : describe;

function session(overrides: Partial<SessionResult> = {}): SessionResult {
  return {
    stdoutText: '',
    stderrText: '',
    exitCode: 0,
    protocolError: undefined,
    timedOut: false,
    childPid: undefined,
    ...overrides,
  };
}

async function waitForFile(path: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      return true;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return existsSync(path);
}

describeUnix('LocalSandboxProvider.stop', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('runs an exec started after stop, so the sandbox files stay usable', async () => {
    const sandboxRootPathParent = await mkdtemp(join(tmpdir(), 'tfy-local-stop-'));
    const codeModeSocketParentPath = join(tmpdir(), 'cm-stop');
    await mkdir(codeModeSocketParentPath, { recursive: true, mode: 0o700 });
    const sandboxRootPath = join(sandboxRootPathParent, 'sandbox');
    await mkdir(join(sandboxRootPath, '.venv', 'bin'), { recursive: true });
    await writeFile(join(sandboxRootPath, '.venv', 'bin', 'python'), '');
    await writeFile(join(sandboxRootPath, '.venv', 'bin', 'pip'), '');
    const provider = new LocalSandboxProvider({
      sandboxRootPathParent,
      codeModeSocketParentPath,
      support: { supported: true, platform: 'darwin', shell: '/bin/bash', python: '/usr/bin/python3' },
      logger: createLogger({ silent: true }),
    });
    jest.mocked(runSupervisorSession).mockResolvedValue(session({ stdoutText: 'hi\n' }));

    try {
      await provider.stop(sandboxRootPath);

      await expect(provider.exec({ sandboxId: sandboxRootPath, command: 'echo hi' })).resolves.toEqual({
        success: true,
        response: { exitCode: 0, result: 'hi\n' },
      });
    } finally {
      await rm(sandboxRootPathParent, { recursive: true, force: true });
    }
  });

  it('kills an in-flight host python -m venv started by ensureVenv', async () => {
    const sandboxRootPathParent = await mkdtemp(join(tmpdir(), 'tfy-vs-'));
    const codeModeSocketParentPath = await mkdtemp(join('/tmp', 'cm-'));
    const sandboxRootPath = join(sandboxRootPathParent, 'sandbox');
    await mkdir(sandboxRootPath, { recursive: true, mode: 0o700 });

    const startedMarker = join(sandboxRootPathParent, 'venv-started');
    const fakePython = join(sandboxRootPathParent, 'fake-python');
    await writeFile(
      fakePython,
      [
        '#!/bin/sh',
        'if [ "$1" = "-m" ] && [ "$2" = "venv" ]; then',
        `  touch ${JSON.stringify(startedMarker)}`,
        '  sleep 120',
        '  exit 0',
        'fi',
        'exit 1',
        '',
      ].join('\n'),
    );
    await chmod(fakePython, 0o755);

    const provider = new LocalSandboxProvider({
      sandboxRootPathParent,
      codeModeSocketParentPath,
      support: {
        supported: true,
        platform: process.platform === 'linux' ? 'linux' : 'darwin',
        shell: '/bin/bash',
        python: fakePython,
      },
      logger: createLogger({ silent: true }),
    });
    jest.mocked(runSupervisorSession).mockResolvedValue(session());

    try {
      const running = provider.exec({ sandboxId: sandboxRootPath, command: 'echo hi' });
      expect(await waitForFile(startedMarker, 5_000)).toBe(true);

      await provider.stop(sandboxRootPath);

      const settled = await Promise.race([
        running.then(result => ({ kind: 'done' as const, result })),
        new Promise<{ kind: 'deadline' }>(resolve => {
          setTimeout(() => {
            resolve({ kind: 'deadline' });
          }, 5_000);
        }),
      ]);
      expect(settled.kind).toBe('done');
      if (settled.kind === 'done') {
        expect(settled.result.success).toBe(false);
        expect(settled.result.success === false ? settled.result.error : '').toMatch(/stopped|venv/i);
      }
      expect(runSupervisorSession).not.toHaveBeenCalled();
    } finally {
      await rm(sandboxRootPathParent, { recursive: true, force: true });
      await rm(codeModeSocketParentPath, { recursive: true, force: true });
    }
  });
});
