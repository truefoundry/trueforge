import { isCallToolResponseResult } from '../../../src/core/mcp/IMCPServer';
import type { ExecResult, SandboxProvider } from '../../../src/core/sandbox/provider/Provider';
import { SANDBOX_EXEC_TOOL_NAME, Sandbox } from '../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger } from '../harnessMocks';

function delay(ms: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });
}

function makeProvider(params: { initDelayMs: number; execDelayMs: number }): SandboxProvider {
  const unsupportedOrgSecret = () => Promise.reject(new Error('test provider does not support org secrets'));
  return {
    type: 'local',
    envSupported: false,
    defaultExecTimeoutSeconds: 60,
    createSandbox: async () => {
      await delay(params.initDelayMs);
      return { sandboxId: '/tmp/raw-duration' };
    },
    exec: async (): Promise<ExecResult> => {
      await delay(params.execDelayMs);
      return { success: true, response: { exitCode: 0, result: 'ok' } };
    },
    createSecret: unsupportedOrgSecret,
    updateSecret: unsupportedOrgSecret,
    deleteSecret: unsupportedOrgSecret,
    getAdditionalInstructions: () => undefined,
    getToolResultDumpDir: sandboxId => `${sandboxId}/tool-results`,
    getGitCredentialsPath: sandboxId => `${sandboxId}/.git-credentials`,
    getFileUploadsDir: sandboxId => `${sandboxId}/uploads`,
    getSkillsDir: sandboxId => `${sandboxId}/skills`,
    getSkillDownloaderPath: sandboxId => `${sandboxId}/skill_downloader.py`,
    getArtifactTransferPath: sandboxId => `${sandboxId}/artifact_transfer_v1.py`,
    getArtifactsDir: sandboxId => `${sandboxId}/artifacts`,
    downloadFile: jest.fn(),
    uploadFile: jest.fn().mockResolvedValue(undefined),
    createCodeModeTransport: jest.fn(),
  };
}

describe('Sandbox exec duration', () => {
  it('records provider.exec time and leaves sandbox init out of execDurationMs', async () => {
    const sandbox = new Sandbox({
      provider: makeProvider({ initDelayMs: 80, execDelayMs: 40 }),
      codeModeApprovalsEnabled: false,
      codeModeApprovalTimeoutMs: 120_000,
      mcpRequestTimeoutMs: 60_000,
      mcpConnectTimeoutMs: 5_000,
      logger: makeSilentLogger(),
      tracing: NOOP_AGENT_TRACING,
    });

    const result = await sandbox.callTool(
      {
        name: SANDBOX_EXEC_TOOL_NAME,
        arguments: { intent: 'pwd', command: 'pwd' },
      },
      { toolCallId: 'call_exec_duration', threadId: 'thread_test' },
    );
    if (!isCallToolResponseResult(result)) {
      throw new Error('expected tool result');
    }

    expect(result.execDurationMs).toBeGreaterThanOrEqual(30);
    expect(result.execDurationMs).toBeLessThan(80);
    const text = result.result.content;
    const serialized = typeof text === 'string' ? text : JSON.stringify(text);
    expect(serialized).not.toContain('execDurationMs');
    expect(serialized).not.toContain('exec_duration_ms');
  });
});
