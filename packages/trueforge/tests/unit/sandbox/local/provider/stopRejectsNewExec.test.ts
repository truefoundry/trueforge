import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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

describeUnix('LocalSandboxProvider.stop', () => {
  it('refuses a new exec started after stop on the same provider instance', async () => {
    const sandboxRootPathParent = await mkdtemp(join(tmpdir(), 'tfy-local-stop-'));
    const codeModeSocketParentPath = join(tmpdir(), 'cm-stop');
    await mkdir(codeModeSocketParentPath, { recursive: true, mode: 0o700 });
    const sandboxRootPath = join(sandboxRootPathParent, 'sandbox');
    await mkdir(join(sandboxRootPath, '.venv', 'bin'), { recursive: true });
    await writeFile(join(sandboxRootPath, '.venv', 'bin', 'python'), '');
    const provider = new LocalSandboxProvider({
      sandboxRootPathParent,
      codeModeSocketParentPath,
      support: { supported: true, platform: 'darwin', shell: '/bin/bash', python: '/usr/bin/python3' },
      logger: createLogger({ silent: true }),
    });
    jest.mocked(runSupervisorSession).mockResolvedValue(session());

    try {
      await provider.stop(sandboxRootPath);

      await expect(provider.exec({ sandboxId: sandboxRootPath, command: 'echo hi' })).resolves.toEqual({
        success: false,
        error: 'Sandbox was stopped before the command started',
      });
      expect(runSupervisorSession).not.toHaveBeenCalled();
    } finally {
      await rm(sandboxRootPathParent, { recursive: true, force: true });
    }
  });
});
