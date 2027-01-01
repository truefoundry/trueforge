import type { ExecResult, SandboxProvider } from '../../../src/core/sandbox/provider/Provider';
import { SANDBOX_EXEC_TOOL_NAME, Sandbox } from '../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger } from '../harnessMocks';

function makeSandbox(): Sandbox {
  const unsupportedOrgSecret = () => Promise.reject(new Error('test provider does not support org secrets'));
  const provider: SandboxProvider = {
    type: 'test',
    envSupported: false,
    defaultExecTimeoutSeconds: 60,
    createSandbox: () => Promise.resolve({ sandboxId: 'raw-1' }),
    createSecret: unsupportedOrgSecret,
    updateSecret: unsupportedOrgSecret,
    deleteSecret: unsupportedOrgSecret,
    exec: (): Promise<ExecResult> => Promise.resolve({ success: true, response: { exitCode: 0, result: 'ok' } }),
    getAdditionalInstructions: () => undefined,
    getToolResultDumpDir: () => '/prov/tool-results',
    getGitCredentialsPath: () => '/prov/.git-credentials',
    getFileUploadsDir: () => '/prov/uploads',
    getSkillsDir: () => '/prov/skills',
    getSkillDownloaderPath: () => '/prov/skill_downloader.py',
    getArtifactTransferPath: () => '/prov/artifact_transfer_v1.py',
    getArtifactsDir: () => '/prov/artifacts',
    downloadFile: jest.fn(),
    uploadFile: jest.fn().mockResolvedValue(undefined),
    createCodeModeTransport: jest.fn(),
  };
  return new Sandbox({
    provider,
    codeModeApprovalTimeoutMs: 120_000,
    mcpRequestTimeoutMs: 60_000,
    mcpConnectTimeoutMs: 5_000,
    logger: makeSilentLogger(),
    tracing: NOOP_AGENT_TRACING,
  });
}

describe('Sandbox approval policies', () => {
  it('remembers a session allow for exec and ignores other tool names', () => {
    const sandbox = makeSandbox();
    expect(sandbox.supportsApprovals).toBe(true);

    sandbox.setApprovalPolicy(SANDBOX_EXEC_TOOL_NAME, { type: 'allow_session' });
    sandbox.setApprovalPolicy('other', { type: 'allow_session' });

    expect(sandbox.getApprovalPolicies()).toEqual({ [SANDBOX_EXEC_TOOL_NAME]: { type: 'allow_session' } });
    expect(sandbox.hasApplicableApprovalPolicy(SANDBOX_EXEC_TOOL_NAME)).toBe(true);
    expect(sandbox.hasApplicableApprovalPolicy('other')).toBe(false);
  });

  it('drops an expired policy when seeding from the previous turn', () => {
    const sandbox = makeSandbox();
    sandbox.seedApprovalPolicies({
      [SANDBOX_EXEC_TOOL_NAME]: { type: 'allow_session', expire_at: '2000-01-01T00:00:00.000Z' },
    });

    expect(sandbox.getApprovalPolicies()).toEqual({});
    expect(sandbox.hasApplicableApprovalPolicy(SANDBOX_EXEC_TOOL_NAME)).toBe(false);
  });

  it('keeps a live seeded policy', () => {
    const sandbox = makeSandbox();
    sandbox.seedApprovalPolicies({
      [SANDBOX_EXEC_TOOL_NAME]: { type: 'allow_session', expire_at: '2099-01-01T00:00:00.000Z' },
    });

    expect(sandbox.hasApplicableApprovalPolicy(SANDBOX_EXEC_TOOL_NAME)).toBe(true);
  });
});
