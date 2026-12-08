import { CodeModeApprovalBroker } from '../../../src/core/runtime/CodeModeApprovalBroker';
import type { CodeModeTransport } from '../../../src/core/sandbox/codeMode/CodeModeTransport';
import type { ExecResult, SandboxExecParams, SandboxProvider } from '../../../src/core/sandbox/provider/Provider';
import { Sandbox, SANDBOX_EXEC_TOOL_NAME } from '../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { makeMockIMCPServer, makeSilentLogger } from '../harnessMocks';

const AGENT_COMMAND = 'echo hello';

function makeSandbox(options: {
  mcpRequestTimeoutMs: number;
  mcpConnectTimeoutMs: number;
  transport?: CodeModeTransport;
  codeModeApprovalsEnabled?: boolean;
  codeModeApprovalTimeoutMs?: number;
  providerExecTimeoutSeconds?: number;
}): {
  sandbox: Sandbox;
  execCalls: SandboxExecParams[];
} {
  const execCalls: SandboxExecParams[] = [];
  const transport = options.transport;
  const unsupportedOrgSecret = () => Promise.reject(new Error('test provider does not support org secrets'));
  const provider: SandboxProvider = {
    type: 'test',
    envSupported: false,
    defaultExecTimeoutSeconds: options.providerExecTimeoutSeconds ?? 60,
    createSandbox: () => Promise.resolve({ sandboxId: 'test-tenant.sandbox-1' }),
    createSecret: unsupportedOrgSecret,
    updateSecret: unsupportedOrgSecret,
    deleteSecret: unsupportedOrgSecret,
    exec: (params): Promise<ExecResult> => {
      execCalls.push(params);
      return Promise.resolve({ success: true, response: { exitCode: 0, result: '' } });
    },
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
    createCodeModeTransport: () => {
      if (transport === undefined) {
        throw new Error('createCodeModeTransport should not be called without a mock transport');
      }
      return transport;
    },
  };
  return {
    sandbox: new Sandbox({
      provider,
      codeModeApprovalsEnabled: options.codeModeApprovalsEnabled ?? false,
      codeModeApprovalTimeoutMs: options.codeModeApprovalTimeoutMs ?? 60_000,
      mcpRequestTimeoutMs: options.mcpRequestTimeoutMs,
      mcpConnectTimeoutMs: options.mcpConnectTimeoutMs,
      logger: makeSilentLogger(),
      tracing: NOOP_AGENT_TRACING,
    }),
    execCalls,
  };
}

async function execAgentCommand(sandbox: Sandbox, execCalls: SandboxExecParams[]): Promise<SandboxExecParams> {
  await sandbox.callTool(
    {
      name: SANDBOX_EXEC_TOOL_NAME,
      arguments: { intent: 'Run command', command: AGENT_COMMAND },
    },
    { toolCallId: 'call_test_exec', threadId: 'thread_test' },
  );
  const call = execCalls.find(item => item.command === AGENT_COMMAND);
  if (!call) throw new Error('Expected agent command');
  return call;
}

describe('Code Mode timeouts', () => {
  it('derives the Code Mode wait from MCP request + connect plus a buffer', async () => {
    let capturedTimeoutSeconds: number | undefined;
    const transport: CodeModeTransport = {
      getClientInstall: () => ({
        content: '#!/usr/bin/env python3\nprint("mock")\n',
        remotePath: '/opt/tfy/mcp-client/mcp_client.py',
        pathBinSymlink: '/usr/local/bin/mcp-client',
      }),
      start: params => {
        capturedTimeoutSeconds = params.requestTimeoutSeconds;
        return Promise.resolve({
          env: {
            TFY_NATS_URL: 'ws://localhost:4223',
            TFY_NATS_SUBJECT_PREFIX: 'sandbox.bridge.test',
            TFY_CM_REQUEST_TIMEOUT_SECONDS: String(params.requestTimeoutSeconds),
          },
        });
      },
      stop: () => Promise.resolve(),
    };
    const { sandbox, execCalls } = makeSandbox({
      mcpRequestTimeoutMs: 90_000,
      mcpConnectTimeoutMs: 30_000,
      transport,
    });
    sandbox.configureCodeMode({
      toolSets: [makeMockIMCPServer({ name: 'github', preload: true })],
      approvalsEnabled: false,
    });

    const call = await execAgentCommand(sandbox, execCalls);

    expect(capturedTimeoutSeconds).toBe(150);
    expect(call.env?.['TFY_CM_REQUEST_TIMEOUT_SECONDS']).toBe('150');
    expect(call.env?.['TFY_CM_SANDBOX_TOOL_CALL_ID']).toBe('call_test_exec');
    expect(call.env?.['PATH']).toBeUndefined();
    expect(call.env?.['PYTHONPATH']).toBe('/opt/tfy/mcp-client');
    const init = execCalls.find(item => item.command.includes('ln -sf'));
    expect(init?.command).toContain('/usr/local/bin/mcp-client');
    expect(init?.command).not.toContain('/opt/tfy/mcp-client/bin/mcp-client');
  });

  it('leaves the exec timeout to the provider default', async () => {
    const { sandbox, execCalls } = makeSandbox({
      mcpRequestTimeoutMs: 90_000,
      mcpConnectTimeoutMs: 30_000,
    });

    const call = await execAgentCommand(sandbox, execCalls);

    expect(call.env?.['TFY_CM_REQUEST_TIMEOUT_SECONDS']).toBeUndefined();
    expect(call.timeoutSeconds).toBeUndefined();
  });

  it('gives an approval-capable exec longer than the bridge request it waits on', async () => {
    const { sandbox, execCalls } = makeSandbox({
      mcpRequestTimeoutMs: 90_000,
      mcpConnectTimeoutMs: 30_000,
      codeModeApprovalsEnabled: true,
      codeModeApprovalTimeoutMs: 90_000,
      providerExecTimeoutSeconds: 60,
    });

    const call = await execAgentCommand(sandbox, execCalls);

    expect(call.timeoutSeconds).toBe(240);
  });

  it('keeps an operator exec timeout that already outlives the bridge request', async () => {
    const { sandbox, execCalls } = makeSandbox({
      mcpRequestTimeoutMs: 90_000,
      mcpConnectTimeoutMs: 30_000,
      codeModeApprovalsEnabled: true,
      codeModeApprovalTimeoutMs: 90_000,
      providerExecTimeoutSeconds: 600,
    });

    const call = await execAgentCommand(sandbox, execCalls);

    expect(call.timeoutSeconds).toBe(600);
  });

  it('tracks a widened approval window', async () => {
    const { sandbox, execCalls } = makeSandbox({
      mcpRequestTimeoutMs: 90_000,
      mcpConnectTimeoutMs: 30_000,
      codeModeApprovalsEnabled: true,
      codeModeApprovalTimeoutMs: 300_000,
      providerExecTimeoutSeconds: 60,
    });

    const call = await execAgentCommand(sandbox, execCalls);

    expect(call.timeoutSeconds).toBe(450);
  });

  it('reports isCodeModeConfigured false when configured with zero MCP servers and guards approval handle attachment', async () => {
    const transport: CodeModeTransport = {
      getClientInstall: () => ({
        content: '#!/usr/bin/env python3\n',
        remotePath: '/opt/tfy/mcp-client/mcp_client.py',
      }),
      start: () => Promise.resolve({ env: {} }),
      stop: () => Promise.resolve(),
    };
    const { sandbox } = makeSandbox({
      mcpRequestTimeoutMs: 90_000,
      mcpConnectTimeoutMs: 30_000,
      transport,
      codeModeApprovalsEnabled: true,
    });
    const broker = new CodeModeApprovalBroker({ approvalTimeoutMs: 60_000 });

    sandbox.configureCodeMode({ toolSets: [], approvalsEnabled: true });
    expect(sandbox.isCodeModeConfigured).toBe(false);
    expect(() => sandbox.setCodeModeApprovalLookup(() => broker)).toThrow(/Code Mode must be configured/);

    sandbox.configureCodeMode({
      toolSets: [makeMockIMCPServer({ name: 'github', preload: true })],
      approvalsEnabled: true,
    });
    expect(sandbox.isCodeModeConfigured).toBe(true);
    sandbox.setCodeModeApprovalLookup(() => broker);
    expect(() => sandbox.setCodeModeApprovalLookup(() => broker)).toThrow(/already set/);

    // Sandbox does not own the broker: closing the sandbox detaches its handle without closing the broker.
    const parked = broker.open({
      threadId: 'thread_test',
      toolCallId: 'call_cm_owned_by_orchestrator',
      sandboxSourceToolCallId: 'call_other_exec',
      toolCall: {
        id: 'call_cm_owned_by_orchestrator',
        type: 'function',
        function: { name: 'tool_a', arguments: '{}' },
        tool_info: {
          type: 'mcp',
          server_id: 'github',
          server_name: 'github',
          name: 'tool_a',
        },
      },
    });
    await sandbox.close();
    expect(broker.owns({ threadId: 'thread_test', toolCallId: 'call_cm_owned_by_orchestrator' })).toBe(true);
    broker.close();
    await expect(parked).resolves.toMatchObject({ cause: 'turn_ended' });
  });
});
