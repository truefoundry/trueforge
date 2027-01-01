import type { TurnRecord } from '../../src/agent-session/models/TurnRecord';
import { createInitialTurnMetricsCheckpoint } from '../../src/agent-session/turnMetrics';
import { TurnResourceResolver } from '../../src/agent-session/TurnResourceResolver';
import { SANDBOX_EXEC_TOOL_NAME, SANDBOX_MCP_SERVER_ID } from '../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import { makeStubPublicSandbox } from '../core/harnessMocks';
import { makeAgentSpec, makeMockILLM, makeSilentLogger } from './testHelpers';

function previousTurnWithExecAllow(expireAt?: string): TurnRecord {
  const now = new Date();
  return {
    turn_id: 'turn-1',
    session_id: 'session-1',
    first_turn_id: 'turn-1',
    ancestor_ids: [],
    previous_turn_id: null,
    active_executor_id: 'executor-1',
    state: {
      status: 'done',
      output: null,
      required_actions: [],
      completed_at: now.toISOString(),
    },
    input: [],
    snapshot: {
      threads: {},
      mcp_servers: {
        [SANDBOX_MCP_SERVER_ID]: {
          id: SANDBOX_MCP_SERVER_ID,
          name: SANDBOX_MCP_SERVER_ID,
          approval_policies: {
            [SANDBOX_EXEC_TOOL_NAME]: {
              type: 'allow_session',
              ...(expireAt === undefined ? {} : { expire_at: expireAt }),
            },
          },
        },
      },
      sandbox_info: null,
      approval_auto_response: null,
      mcp_auth_auto_response: null,
      ask_user_questions: null,
      ...createInitialTurnMetricsCheckpoint(now.toISOString()),
    },
    created_at: now,
    updated_at: now,
    custom: null,
  };
}

function makeResolver(sandbox: ReturnType<typeof makeStubPublicSandbox>): TurnResourceResolver {
  return new TurnResourceResolver({
    modelRouting: undefined,
    llm: () =>
      Promise.resolve({
        modelClient: makeMockILLM(),
        defaultModelParams: {},
        providerType: undefined,
      }),
    mcp: () => Promise.resolve(undefined),
    mcpRequestTimeoutMs: 60_000,
    mcpConnectTimeoutMs: 5_000,
    sandboxProvider: () => Promise.resolve(sandbox),
    decisionModel: undefined,
    logger: makeSilentLogger(),
  });
}

describe('TurnResourceResolver.resolveSandbox policies', () => {
  it('restores a live exec allow from the previous turn snapshot', async () => {
    const sandbox = makeStubPublicSandbox();
    const resolver = makeResolver(sandbox);

    const resolved = await resolver.resolveSandbox({
      spec: makeAgentSpec({ config: { sandbox: { enabled: true } } }),
      previousTurn: previousTurnWithExecAllow(),
      signal: new AbortController().signal,
      tracing: NOOP_AGENT_TRACING,
    });

    expect(resolved).toBe(sandbox);
    expect(sandbox.hasApplicableApprovalPolicy(SANDBOX_EXEC_TOOL_NAME)).toBe(true);
  });

  it('does not restore an expired exec allow', async () => {
    const sandbox = makeStubPublicSandbox();
    const resolver = makeResolver(sandbox);

    await resolver.resolveSandbox({
      spec: makeAgentSpec({ config: { sandbox: { enabled: true } } }),
      previousTurn: previousTurnWithExecAllow('2000-01-01T00:00:00.000Z'),
      signal: new AbortController().signal,
      tracing: NOOP_AGENT_TRACING,
    });

    expect(sandbox.hasApplicableApprovalPolicy(SANDBOX_EXEC_TOOL_NAME)).toBe(false);
  });
});
