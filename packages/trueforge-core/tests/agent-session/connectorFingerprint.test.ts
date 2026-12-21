import winston from 'winston';
import { AgentSpecSchema } from '../../src/agent-session/schemas/agentSpec';
import type { TurnRecord } from '../../src/agent-session/store/SessionStore';
import { TurnResourceResolver } from '../../src/agent-session/TurnResourceResolver';
import type { MCPServerInitInfo } from '../../src/core/events/schema';
import { computeConnectorFingerprint, RemoteMCP } from '../../src/core/mcp/RemoteMCP';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';

const silentLogger = winston.createLogger({ silent: true });

const GITHUB_URL_A = 'https://mcp-a.example.com/github';
const GITHUB_URL_B = 'https://mcp-b.example.com/github';

function makePreviousTurn(mcpServers: Record<string, MCPServerInitInfo>): TurnRecord {
  return {
    id: 'turn-prev',
    session_id: 'sess-1',
    tenant_id: 'tenant-1',
    user_id: 'user-1',
    status: 'completed',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    previous_turn_id: 'none',
    snapshot: {
      threads: {},
      mcp_servers: mcpServers,
    },
  };
}

function makeResolver(url: string): TurnResourceResolver {
  return new TurnResourceResolver({
    llm: () => Promise.reject(new Error('llm not expected')),
    mcp: name => Promise.resolve(name === 'github' ? { name: 'github', description: 'GitHub MCP', url } : undefined),
    mcpRequestTimeoutMs: 5_000,
    mcpConnectTimeoutMs: 5_000,
    logger: silentLogger,
  });
}

const spec = AgentSpecSchema.parse({
  instructions: 'test',
  mcp_servers: [{ name: 'github' }],
});

describe('TurnResourceResolver connector_fingerprint binding', () => {
  it('carries over approval_policies and session_id when connector_fingerprint matches', async () => {
    const resolver = makeResolver(GITHUB_URL_A);
    const previousTurn = makePreviousTurn({
      github: {
        id: 'github',
        name: 'github',
        session_id: 'mcp-sess-1',
        connector_fingerprint: computeConnectorFingerprint(GITHUB_URL_A),
        approval_policies: { create_pr: { type: 'allow_session' } },
      },
    });

    const resolved = await resolver.resolveAgentDefinition({
      spec,
      previousTurn,
      signal: new AbortController().signal,
      tracing: NOOP_AGENT_TRACING,
    });

    const toolSet = resolved.definition.toolSets?.[0];
    expect(toolSet).toBeDefined();
    expect(toolSet?.getApprovalPolicies()).toEqual({ create_pr: { type: 'allow_session' } });
  });

  it('drops approval_policies and session_id when connector_fingerprint mismatches', async () => {
    const resolver = makeResolver(GITHUB_URL_B);
    const previousTurn = makePreviousTurn({
      github: {
        id: 'github',
        name: 'github',
        session_id: 'mcp-sess-1',
        connector_fingerprint: computeConnectorFingerprint(GITHUB_URL_A),
        approval_policies: { create_pr: { type: 'allow_session' } },
      },
    });

    const resolved = await resolver.resolveAgentDefinition({
      spec,
      previousTurn,
      signal: new AbortController().signal,
      tracing: NOOP_AGENT_TRACING,
    });

    const toolSet = resolved.definition.toolSets?.[0];
    expect(toolSet).toBeDefined();
    expect(toolSet?.getApprovalPolicies()).toEqual({});
  });

  it('drops approval_policies and session_id for legacy snapshots without connector_fingerprint', async () => {
    const resolver = makeResolver(GITHUB_URL_A);
    const previousTurn = makePreviousTurn({
      github: {
        id: 'github',
        name: 'github',
        session_id: 'mcp-sess-1',
        approval_policies: { create_pr: { type: 'allow_session' } },
      },
    });

    const resolved = await resolver.resolveAgentDefinition({
      spec,
      previousTurn,
      signal: new AbortController().signal,
      tracing: NOOP_AGENT_TRACING,
    });

    const toolSet = resolved.definition.toolSets?.[0];
    expect(toolSet).toBeDefined();
    expect(toolSet?.getApprovalPolicies()).toEqual({});
  });

  it('produces identical fingerprints for the same URL and different ones for different URLs', () => {
    const mcpA = new RemoteMCP({
      id: 'github',
      connection: { name: 'github', description: '', url: GITHUB_URL_A },
      requestTimeoutMs: 5_000,
      connectTimeoutMs: 5_000,
      logger: silentLogger,
      signal: new AbortController().signal,
    });
    const mcpB = new RemoteMCP({
      id: 'github',
      connection: { name: 'github', description: '', url: GITHUB_URL_B },
      requestTimeoutMs: 5_000,
      connectTimeoutMs: 5_000,
      logger: silentLogger,
      signal: new AbortController().signal,
    });

    expect(mcpA.connectorFingerprint).toBe(computeConnectorFingerprint(GITHUB_URL_A));
    expect(mcpA.connectorFingerprint).not.toBe(mcpB.connectorFingerprint);
  });
});
