import type { Logger } from 'winston';
import winston from 'winston';
import type { ILLM } from '../../src/core/llm/ILLM';
import type { Model } from '../../src/core/llm/model';
import type { AgentToolSchema, IToolSet, ListToolsResponse } from '../../src/core/mcp/IMCPServer';
import type { McpServerClass } from '../../src/core/observability/operationMetrics';
import type { SandboxProvider } from '../../src/core/sandbox/provider/Provider';
import { Sandbox } from '../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';

export const OBJECT_INPUT_SCHEMA = { type: 'object' as const, properties: {} };

export const TEST_MODEL_NAME = 'test/test-model';

export const TEST_MODEL: Model = { name: TEST_MODEL_NAME };

/** Minimal typed ILLM stub — both methods required by the interface. */
export function makeMockILLM(overrides: Partial<ILLM> = {}): ILLM {
  return {
    create: jest.fn(),
    createNonStream: jest.fn(),
    ...overrides,
  };
}

/**
 * Real Winston logger (silent). Prefer this over structural casts.
 * `child` is wired to return the same instance so spies on the root logger still fire.
 */
export function makeSilentLogger(): Logger {
  const logger = winston.createLogger({ silent: true, transports: [] });
  logger.child = () => logger;
  return logger;
}

export function makeMockIMCPServer(params: {
  name: string;
  id?: string | undefined;
  description?: string | undefined;
  preload: boolean;
  /** When set, overrides default `hasPreloadedTools` (defaults to `preload`). */
  hasPreloadedTools?: boolean | undefined;
  preloadTools?: string[] | undefined;
  tools?: AgentToolSchema[] | undefined;
  serverClass?: McpServerClass | undefined;
}): IToolSet {
  return {
    name: params.name,
    id: params.id ?? params.name,
    description: params.description,
    serverClass: params.serverClass ?? 'local',
    preload: params.preload,
    hasPreloadedTools: params.hasPreloadedTools ?? params.preload,
    listTools: jest.fn((): Promise<ListToolsResponse> =>
      Promise.resolve({
        result: {
          tools: params.tools ?? [
            { name: 'tool_a', description: 'A', inputSchema: OBJECT_INPUT_SCHEMA, preload: params.preload },
          ],
        },
        newConnectionInfo: undefined,
      }),
    ),
    callTool: jest.fn(),
    toolCallInfo: jest.fn(),
    identifyToolCall: jest.fn(),
    setApprovalPolicy: jest.fn(),
    getApprovalPolicies: jest.fn(() => ({})),
    supportsApprovals: false,
    hasApplicableApprovalPolicy: jest.fn(() => false),
  };
}

export function makeStubPublicSandbox(): Sandbox {
  const unsupportedOrgSecret = () => Promise.reject(new Error('test provider does not support org secrets'));
  const provider: SandboxProvider = {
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
  return new Sandbox({
    provider,
    codeModeApprovalsEnabled: false,
    codeModeApprovalTimeoutMs: 120_000,
    mcpRequestTimeoutMs: 60_000,
    mcpConnectTimeoutMs: 5_000,
    logger: makeSilentLogger(),
    tracing: NOOP_AGENT_TRACING,
  });
}

/** Extract `mcp server: <name>` labels from an LLM tools array (public create() body). */
export function mcpServerNamesFromTools(tools: unknown): string[] {
  if (!Array.isArray(tools)) {
    return [];
  }
  const names: string[] = [];
  for (const tool of tools) {
    if (!tool || typeof tool !== 'object' || !('function' in tool)) {
      continue;
    }
    const fn = (tool as { function?: unknown }).function;
    if (!fn || typeof fn !== 'object' || !('description' in fn)) {
      continue;
    }
    const description = (fn as { description?: unknown }).description;
    if (typeof description !== 'string') {
      continue;
    }
    const match = /^mcp server: ([^\n]+)/.exec(description);
    const serverName = match?.[1];
    if (serverName !== undefined && !names.includes(serverName)) {
      names.push(serverName);
    }
  }
  return names;
}
