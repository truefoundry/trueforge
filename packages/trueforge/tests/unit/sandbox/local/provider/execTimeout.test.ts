import { Registry } from '@prometheus-io/client';
import { configureOperationMetrics } from '@truefoundry/trueforge-core/core';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from 'winston';
import { createOperationMetrics } from '../../../../../src/observability/agentMetrics';
import { runSupervisorSession, type SessionResult } from '../../../../../src/sandbox/local/core/hostRun';
import { LocalSandboxProvider } from '../../../../../src/sandbox/local/provider/LocalSandboxProvider';

jest.mock('../../../../../src/sandbox/local/core/hostRun', () => ({
  ...jest.requireActual('../../../../../src/sandbox/local/core/hostRun'),
  initSrt: jest.fn().mockResolvedValue(undefined),
  runSupervisorSession: jest.fn(),
}));

const describeUnix = process.platform === 'win32' ? describe.skip : describe;

function session(overrides: Partial<SessionResult>): SessionResult {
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

async function makeSandbox(): Promise<{
  provider: LocalSandboxProvider;
  sandboxRootPath: string;
  cleanup: () => Promise<void>;
}> {
  const sandboxRootPathParent = await mkdtemp(join(tmpdir(), 'tfy-local-timeout-'));
  const codeModeSocketParentPath = join(tmpdir(), 'cm');
  await mkdir(codeModeSocketParentPath, { recursive: true, mode: 0o700 });
  const sandboxRootPath = join(sandboxRootPathParent, 'sandbox');
  // Present python + pip skip host `python -m venv` and sandboxed ensurepip so
  // the mocked runSupervisorSession sequence stays: pydantic probe, then exec.
  await mkdir(join(sandboxRootPath, '.venv', 'bin'), { recursive: true });
  await writeFile(join(sandboxRootPath, '.venv', 'bin', 'python'), '');
  await writeFile(join(sandboxRootPath, '.venv', 'bin', 'pip'), '');
  const provider = new LocalSandboxProvider({
    sandboxRootPathParent,
    codeModeSocketParentPath,
    support: { supported: true, platform: 'darwin', shell: '/bin/bash', python: '/usr/bin/python3' },
    logger: createLogger({ silent: true }),
  });
  return { provider, sandboxRootPath, cleanup: () => rm(sandboxRootPathParent, { recursive: true, force: true }) };
}

afterEach(() => {
  configureOperationMetrics(undefined);
  jest.clearAllMocks();
});

describeUnix('LocalSandboxProvider.exec timeouts', () => {
  it('records a sandbox exec timeout when the command ran past its limit', async () => {
    const registry = new Registry();
    configureOperationMetrics(createOperationMetrics(registry));
    const { provider, sandboxRootPath, cleanup } = await makeSandbox();
    // First call is the venv pydantic probe; the second is the command itself.
    jest
      .mocked(runSupervisorSession)
      .mockResolvedValueOnce(session({}))
      .mockResolvedValueOnce(session({ exitCode: 1, timedOut: true }));
    try {
      await provider.exec({ sandboxId: sandboxRootPath, command: 'sleep 999', timeoutSeconds: 1 });

      expect(await registry.metrics()).toContain('tfg_agent_sandbox_interruptions_total{reason="exec_timeout"} 1');
    } finally {
      await cleanup();
    }
  });

  it('does not record a command that failed on its own', async () => {
    const registry = new Registry();
    configureOperationMetrics(createOperationMetrics(registry));
    const { provider, sandboxRootPath, cleanup } = await makeSandbox();
    jest
      .mocked(runSupervisorSession)
      .mockResolvedValueOnce(session({}))
      .mockResolvedValueOnce(session({ exitCode: 2 }));
    try {
      await provider.exec({ sandboxId: sandboxRootPath, command: 'cat missing' });

      expect(await registry.metrics()).not.toContain('tfg_agent_sandbox_interruptions_total{reason="exec_timeout"}');
    } finally {
      await cleanup();
    }
  });
});
