import { InstructionBuilder } from '../../../src/core/InstructionBuilder';
import type { SandboxProvider } from '../../../src/core/sandbox/provider/Provider';
import { Sandbox } from '../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { makeMockIMCPServer, makeSilentLogger } from '../harnessMocks';

function makeProvider(): SandboxProvider {
  const unsupportedOrgSecret = () => Promise.reject(new Error('test provider does not support org secrets'));
  return {
    type: 'test',
    envSupported: false,
    defaultExecTimeoutSeconds: 60,
    createSandbox: jest.fn(),
    createSecret: unsupportedOrgSecret,
    updateSecret: unsupportedOrgSecret,
    deleteSecret: unsupportedOrgSecret,
    exec: jest.fn(),
    getAdditionalInstructions: () => undefined,
    getToolResultDumpDir: () => '/tmp/tool-results',
    getGitCredentialsPath: () => '/tmp/.git-credentials',
    getFileUploadsDir: () => '/tmp/uploads',
    getSkillsDir: () => '/opt/tfy/skills',
    getSkillDownloaderPath: () => '/opt/tfy/skill_downloader.py',
    getArtifactTransferPath: () => '/opt/tfy/artifact_transfer_v1.py',
    getArtifactsDir: () => '/opt/tfy/artifacts',
    downloadFile: jest.fn(),
    uploadFile: jest.fn(),
    createCodeModeTransport: jest.fn(),
  };
}

function renderCodeModePrompt(codeModeApprovalsEnabled: boolean): string {
  const sandbox = new Sandbox({
    provider: makeProvider(),
    codeModeApprovalsEnabled,
    codeModeApprovalTimeoutMs: 120_000,
    mcpRequestTimeoutMs: 60_000,
    mcpConnectTimeoutMs: 5_000,
    logger: makeSilentLogger(),
    tracing: NOOP_AGENT_TRACING,
  });
  sandbox.configureCodeMode({
    toolSets: [makeMockIMCPServer({ name: 'github', preload: true })],
    approvalsEnabled: codeModeApprovalsEnabled,
  });
  const builder = new InstructionBuilder('root');
  sandbox.buildInstruction(builder);
  return builder.build();
}

describe('Sandbox Code Mode instructions', () => {
  it('tells the agent to start approval-gated calls together when approvals are on', () => {
    const prompt = renderCodeModePrompt(true);

    expect(prompt).toContain('A tool that needs approval waits on a person');
    expect(prompt).toContain('MUST NOT await one approval-gated call before starting the next');
  });

  it('says nothing about waiting for approval when approvals are off', () => {
    const prompt = renderCodeModePrompt(false);

    expect(prompt).not.toContain('approval-gated');
    // The flag only adds guidance; the rest of the Code Mode section is untouched.
    expect(prompt).toContain('The Agent MUST NOT fan out a large number of concurrent calls');
  });
});
