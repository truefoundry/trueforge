import type { Decision } from '../../../src/core/decision/IDecisionModel';
import { EXEC_DECISION_QUESTION } from '../../../src/core/execApproval/question';
import { getEmptyUsage } from '../../../src/core/llm/LLMTypes';
import type { ExecResult, SandboxProvider } from '../../../src/core/sandbox/provider/Provider';
import { Sandbox, SANDBOX_EXEC_TOOL_NAME } from '../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger } from '../../core/harnessMocks';

export function decisionWith(probability: number): Decision {
  return {
    model: 'jev',
    answers: [{ type: 'predicate', name: EXEC_DECISION_QUESTION.name, probability }],
    usage: {
      input_tokens: 0,
      input_tokens_details: { cache_write_tokens: 0, cached_tokens: 0 },
      output_tokens: 0,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 0,
    },
  };
}

function readyExec(): Promise<ExecResult> {
  return Promise.resolve({ success: true, response: { exitCode: 0, result: 'ok' } });
}

function makeProvider(): SandboxProvider {
  const unsupportedOrgSecret = () => Promise.reject(new Error('test provider does not support org secrets'));
  return {
    type: 'test',
    envSupported: false,
    defaultExecTimeoutSeconds: 60,
    createSandbox: () => Promise.resolve({ sandboxId: 'raw-1' }),
    createSecret: unsupportedOrgSecret,
    updateSecret: unsupportedOrgSecret,
    deleteSecret: unsupportedOrgSecret,
    exec: () => readyExec(),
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
}

// eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
export async function* execToolCallStream(input: { id: string; arguments: string }) {
  yield {
    id: `chunk-${input.id}`,
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test-model',
    choices: [
      {
        index: 0,
        delta: {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: input.id,
              type: 'function',
              function: { name: SANDBOX_EXEC_TOOL_NAME, arguments: input.arguments },
            },
          ],
        },
        finish_reason: 'tool_calls',
      },
    ],
  };
  return {
    output: {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: input.id,
          type: 'function',
          function: { name: SANDBOX_EXEC_TOOL_NAME, arguments: input.arguments },
        },
      ],
    },
    usage: getEmptyUsage(),
    finish_reason: 'tool_calls',
  };
}

export function makeSandbox(): Sandbox {
  return new Sandbox({
    provider: makeProvider(),
    codeModeApprovalTimeoutMs: 120_000,
    mcpRequestTimeoutMs: 60_000,
    mcpConnectTimeoutMs: 5_000,
    logger: makeSilentLogger(),
    tracing: NOOP_AGENT_TRACING,
  });
}
