import { OpenAPIHono } from '@hono/zod-openapi';
import { AgentSpecSchema, Sessions, type TurnHandle } from '@truefoundry/trueforge-core/agent-session';
import { RequestReplyRouter } from '@truefoundry/trueforge-core/request-reply';
import type { Transaction } from 'kysely';
import { createClient } from 'redis';
import { createLogger } from 'winston';
import { makeCreateTurnInput } from '../../../../trueforge-core/tests/agent-session/testHelpers';
import { createInternalMetricsRouter } from '../../../src/apis/sessionMetrics';
import {
  createInternalSessionsRouter,
  createSessionsRouter,
  type SessionsRouterDeps,
} from '../../../src/apis/sessions';
import { createTurnsRouter } from '../../../src/apis/turns';
import { TrueForgeAuthorizer, type Authorizer } from '../../../src/auth/authorizer';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import configuration from '../../../src/config';
import { EmptyCapabilitiesStore } from '../../../src/db/capabilitiesStore';
import { McpServerWithAuthStore } from '../../../src/db/McpServerWithAuthStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteArtifactStore } from '../../../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteMemoryProviderStore } from '../../../src/db/sqlite/memory-provider-store/SqliteMemoryProviderStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSessionMetricsStore } from '../../../src/db/sqlite/session-metrics/SqliteSessionMetricsStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSkillStore } from '../../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteOAuthTokenStore } from '../../../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import type { Database } from '../../../src/db/sqlite/types';
import { SqliteWebSearchProviderStore } from '../../../src/db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore';
import { EmptyUserStore } from '../../../src/db/userStore';
import { ActiveTurnRegistry } from '../../../src/runtime/activeTurns';
import { EventSubscriptionRegistry } from '../../../src/runtime/event-subscription/index.js';
import { ListSessionArtifactsResponseSchema } from '../../../src/schemas/artifact';
import { GetSessionResponseSchema, ListSessionsResponseSchema } from '../../../src/schemas/session';
import {
  GetSessionMetricsChartDataResponseSchema,
  GetSessionMetricsChartResponseSchema,
  GetSessionMetricsMeterResponseSchema,
} from '../../../src/schemas/sessionMetrics';
import { newId } from '../../../src/utils/id';
import { noModelRouting } from '../modelRoutingHelpers';

const inlineSpec = AgentSpecSchema.parse({
  model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
  instructions: 'inline',
});

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function expectCalledWithAllowInlineResources(...resolvers: jest.Mock[]): void {
  for (const resolve of resolvers) {
    expect(resolve).toHaveBeenCalledWith({ c: expect.anything(), allowInlineResources: true });
  }
}

function clearResolvers(...resolvers: jest.Mock[]): void {
  for (const resolve of resolvers) {
    resolve.mockClear();
  }
}

const deniedCanAccessAgent = jest.fn((_input: Parameters<Authorizer['canAccessAgent']>[0]) => Promise.resolve(false));
const denyAllAuthorizer: Authorizer = {
  listAgentsWithAccess: () => Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: [] }),
  canAccessAgent: deniedCanAccessAgent,
  getPermissions: async ({ resourceType, resourceIds }) => ({
    type: resourceType,
    permissions: Object.fromEntries(resourceIds.map(id => [id, []])),
  }),
};

describe('sessions HTTP agent binding', () => {
  let app: OpenAPIHono;
  let agentStore: SqliteAgentStore;
  let artifactStore: SqliteArtifactStore;
  let sessionStore: SqliteSessionStore;
  let sessionMetricsStore: SqliteSessionMetricsStore;
  let configurationStore: SqliteConfigurationStore;
  let webSearchProviderStore: SqliteWebSearchProviderStore;
  let memoryProviderStore: SqliteMemoryProviderStore;
  let sandboxProviderStore: SqliteSandboxProviderStore;
  let sessionDeps: SessionsRouterDeps<Transaction<Database>>;
  let resolveModelProviderStore: jest.Mock;
  let resolveMcpServerStore: jest.Mock;
  let resolveSkillStore: jest.Mock;

  beforeEach(async () => {
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    sessionStore = new SqliteSessionStore(db);
    sessionMetricsStore = new SqliteSessionMetricsStore(db);
    const sessions = new Sessions({ sessionStore });
    const modelProviderStore = new SqliteModelProviderStore(db);
    const mcpServerStore = new SqliteMcpServerStore(db);
    const skillStore = new SqliteSkillStore(db);
    sandboxProviderStore = new SqliteSandboxProviderStore(db);
    const sandboxEnvironmentStore = new SqliteSandboxEnvironmentStore(db);
    webSearchProviderStore = new SqliteWebSearchProviderStore(db);
    memoryProviderStore = new SqliteMemoryProviderStore(db);
    configurationStore = new SqliteConfigurationStore(db);
    agentStore = new SqliteAgentStore(db);
    artifactStore = new SqliteArtifactStore(db);

    await modelProviderStore.upsertProvider({
      tenant_id: 'default',
      name: 'anthropic',
      manifest: {
        type: 'anthropic',
        base_url: 'https://api.anthropic.com/v1',
        auth: { api_key: 'sk-ant-secret' },
        models: [
          {
            model_id: 'claude-sonnet-4-6',
            name: 'claude-sonnet-4-6',
            properties: { context_length: 200000, max_output_tokens: 32768 },
          },
        ],
      },
    });

    resolveModelProviderStore = jest.fn(() => modelProviderStore);
    resolveMcpServerStore = jest.fn(() => mcpServerStore);
    resolveSkillStore = jest.fn(() => skillStore);
    const deps: SessionsRouterDeps<Transaction<Database>> = {
      resolveModelRouting: noModelRouting,
      accessControlStore: new SqliteAccessControlStore(db),
      activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
      artifactStore,
      authorizer: new TrueForgeAuthorizer(),
      logger: createLogger({ silent: true }),
      redis: createClient(),
      requestReplyRouter: new RequestReplyRouter(),
      resolveAgentStore: () => agentStore,
      resolveMcpServerStore,
      resolveModelProviderStore,
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      resolveSkillStore,
      sandboxEnvironmentStore,
      sandboxProviderStore,
      sessions,
      sessionStore,
      userStore: new EmptyUserStore(),
      webSearchProviderStore,
      memoryProviderStore,
      configurationStore,
      withTransaction: callback => db.transaction().execute(callback),
    };
    sessionDeps = deps;
    app = new OpenAPIHono();
    app.route('/', createSessionsRouter(deps));
    const tokenStore = new SqliteOAuthTokenStore(db);
    app.route(
      '/',
      createTurnsRouter({
        resolveModelRouting: noModelRouting,
        activeTurns: deps.activeTurns,
        authorizer: deps.authorizer,
        eventSubscriptions: new EventSubscriptionRegistry(undefined),
        logger: deps.logger,
        requestReplyRouter: deps.requestReplyRouter,
        resolveAgentStore: () => agentStore,
        resolveRequestContext: deps.resolveRequestContext,
        resolveTurnExecutionStores: () =>
          Promise.resolve({
            agentStore,
            capabilitiesStore: new EmptyCapabilitiesStore(),
            modelProviderStore,
            mcpServerStore: new McpServerWithAuthStore({
              store: mcpServerStore,
              tokenStore,
              clientName: 'test-client',
            }),
            skillStore,
            sandboxProviderStore,
            webSearchProviderStore,
            configurationStore,
            memory: undefined,
          }),
        sandboxEnvironmentStore,
        sandboxProviderStore,
        sessions,
        sessionStore,
        channelStore: new SqliteChannelStore(db),
        accessControlStore: new SqliteAccessControlStore(db),
      }),
    );
    app.route('/api/internal/sessions', createInternalSessionsRouter(deps));
    app.route(
      '/api/internal/metrics',
      createInternalMetricsRouter({
        sessionMetricsStore,
        resolveRequestContext: deps.resolveRequestContext,
        resolveAgentStore: deps.resolveAgentStore,
        authorizer: deps.authorizer,
      }),
    );
  });

  it('creates a session from an inline AgentSpec', async () => {
    const res = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      data: {
        id: string;
        created_by_subject: {
          subject_id: string;
          subject_type: string;
          subject_display_name: string;
        };
        agent: { type: 'inline'; spec: { instructions?: string } };
        metrics: unknown;
      };
    };
    expect(json.data.agent.type).toBe('inline');
    expect(json.data.agent.spec.instructions).toBe('inline');
    expect(json.data.created_by_subject).toEqual({
      subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
      subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
      subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
    });
    expect(json.data.metrics).toEqual({ total_duration_ms: 0, total_turns: 0 });
  });

  it('rejects an inline session with sandbox enabled and no environment_name', async () => {
    await sandboxProviderStore.upsertSandboxProvider({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      manifest: {
        type: 'daytona',
        auth: { api_key: 'dtn-test' },
        exec_timeout_ms: 60_000,
        auto_stop_interval_in_minutes: 5,
        auto_archive_interval_in_minutes: 60,
        auto_delete_interval_in_minutes: 7200,
      },
    });
    const res = await app.request(
      '/',
      jsonInit('POST', {
        agent: {
          spec: AgentSpecSchema.parse({
            model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
            instructions: 'inline',
            config: { sandbox: { enabled: true } },
          }),
        },
      }),
    );
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('sandbox.environment_name is required when sandbox is enabled');
  });

  it('returns last_turn_details on get and list', async () => {
    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const session = GetSessionResponseSchema.parse(await created.json()).data;
    expect(session.last_turn_details).toBeNull();

    await sessionStore.createTurn(makeCreateTurnInput({ sessionId: session.id, turnId: 'turn-1' }));
    const expected = { id: 'turn-1', state: { status: 'running' } };

    const fetched = await app.request(`/${session.id}`);
    expect(GetSessionResponseSchema.parse(await fetched.json()).data.last_turn_details).toEqual(expected);

    const listed = ListSessionsResponseSchema.parse(await (await app.request('/')).json()).data;
    expect(listed.find(item => item.id === session.id)?.last_turn_details).toEqual(expected);
  });

  it('returns 404 when creating a session for an unknown agent name', async () => {
    const missing = await app.request('/', jsonInit('POST', { agent: { name: 'does-not-exist' } }));
    expect(missing.status).toBe(404);
  });

  it('creates a named session and filters list by agent_id', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'named-agent',
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
        instructions: 'from-registry',
      }),
      external_id: null,
    });

    const created = await app.request('/', jsonInit('POST', { agent: { name: agent.name } }));
    expect(created.status).toBe(201);
    const json = (await created.json()) as {
      data: { id: string; agent: { type: 'reference'; id: string; name: string | null } };
    };
    expect(json.data.agent).toEqual({ type: 'reference', id: agent.id, name: agent.name });

    const listed = await app.request(`/?agent_id=${encodeURIComponent(agent.id)}`);
    expect(listed.status).toBe(200);
    const listJson = (await listed.json()) as {
      data: { id: string; agent: { type: 'reference'; id: string; name: string | null } }[];
    };
    expect(listJson.data.every(row => row.agent.id === agent.id)).toBe(true);
    expect(listJson.data.some(row => row.id === json.data.id)).toBe(true);
  });

  it('returns both tenant-wide and caller metrics to the manager of a named agent', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'metrics-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: null,
    });
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'my-metrics-session',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'other-user-metrics-session',
      created_by_subject: { subject_id: 'someone-else', subject_type: 'user', subject_display_name: 'someone-else' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });
    const start = new Date(Date.now() - 60 * 60 * 1000);
    const end = new Date(Date.now() + 60 * 60 * 1000);
    const query = new URLSearchParams({
      agent_id: agent.id,
      start_timestamp: start.toISOString(),
      end_timestamp: end.toISOString(),
    });

    const response = await app.request(`/api/internal/metrics/meters?${query.toString()}`);

    expect(response.status).toBe(200);
    const meters = GetSessionMetricsMeterResponseSchema.parse(await response.json());
    expect(meters.data.meters).toHaveLength(12);
    // An `all` scope does not partition agents per user, so totals cover both sessions.
    expect(meters.data.meters.find(meter => meter.name === 'total_sessions')?.aggregate_value).toBe(2);
    expect(meters.data.meters.find(meter => meter.name === 'total_sessions')?.created_by_me_aggregate_value).toBe(1);
    expect(meters.data.meters.find(meter => meter.name === 'total_turns')?.aggregate_value).toBe(0);
    expect(meters.data.meters.find(meter => meter.name === 'total_cost_in_usd')?.aggregate_value).toBe(0);
    expect(meters.data.meters.find(meter => meter.name === 'avg_turns_per_session')?.aggregate_value).toBe(0);
    expect(meters.data.meters.find(meter => meter.name === 'p95_session_duration_ms')?.aggregate_value).toBe(0);

    const sessionsChartResponse = await app.request(
      `/api/internal/metrics/charts-data?${query.toString()}&chart_name=sessions_over_time`,
    );
    expect(sessionsChartResponse.status).toBe(200);
    const sessionsChart = GetSessionMetricsChartDataResponseSchema.parse(await sessionsChartResponse.json());
    expect(sessionsChart.data.graphs[0]?.graph_lines[0]?.values.reduce((sum, point) => sum + point.value, 0)).toBe(2);
  });

  it('lets a holder of an agent session role read named sessions and events, and a manager read metrics, but not mutate them', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      name: 'managed-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: 'managed-agent-external',
    });
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'managed-session',
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });
    await sessionDeps.accessControlStore.createRoleGrants({
      tenant_id: 'default',
      grants: [
        {
          resource_type: 'agent',
          resource_id: agent.id,
          subject: { subject_type: 'user', subject_id: STANDALONE_REQUEST_CONTEXT.subject.id },
          role: 'agent-session-viewer',
        },
      ],
    });
    const managerAuthorizer: Authorizer = {
      listAgentsWithAccess: input =>
        Promise.resolve(
          input.action === 'manage'
            ? { kind: 'agent_external_ids', agent_external_ids: ['managed-agent-external'] }
            : { kind: 'agent_external_ids', agent_external_ids: [] },
        ),
      canAccessAgent: input =>
        Promise.resolve(input.action === 'manage' && input.agent.external_id === 'managed-agent-external'),
      getPermissions: async ({ resourceType, resourceIds }) => ({
        type: resourceType,
        permissions: Object.fromEntries(resourceIds.map(id => [id, []])),
      }),
    };
    const managerDeps = {
      ...sessionDeps,
      requestReplyRouter: new RequestReplyRouter(),
      authorizer: managerAuthorizer,
      agentRolesEnabled: true,
    };
    const managerApp = new OpenAPIHono();
    managerApp.route('/', createSessionsRouter(managerDeps));
    managerApp.route(
      '/api/internal/metrics',
      createInternalMetricsRouter({
        sessionMetricsStore,
        resolveRequestContext: managerDeps.resolveRequestContext,
        resolveAgentStore: managerDeps.resolveAgentStore,
        authorizer: managerAuthorizer,
      }),
    );

    expect((await managerApp.request('/managed-session')).status).toBe(200);
    expect((await managerApp.request('/managed-session/events')).status).toBe(200);
    const listed = await managerApp.request('/');
    expect(ListSessionsResponseSchema.parse(await listed.json()).data.map(session => session.id)).toContain(
      'managed-session',
    );
    const listedMine = await managerApp.request('/?created_by_me=true');
    expect(listedMine.status).toBe(200);
    expect(ListSessionsResponseSchema.parse(await listedMine.json()).data.map(session => session.id)).not.toContain(
      'managed-session',
    );
    expect((await managerApp.request('/?created_by_me=maybe')).status).toBe(400);

    const own = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(own.status).toBe(201);
    const ownId = ((await own.json()) as { data: { id: string } }).data.id;
    expect(
      ListSessionsResponseSchema.parse(await (await app.request('/?created_by_me=true')).json()).data.map(
        session => session.id,
      ),
    ).toContain(ownId);

    const query = new URLSearchParams({
      agent_id: agent.id,
      start_timestamp: new Date(Date.now() - 60_000).toISOString(),
      end_timestamp: new Date(Date.now() + 60_000).toISOString(),
    });
    const metrics = GetSessionMetricsMeterResponseSchema.parse(
      await (await managerApp.request(`/api/internal/metrics/meters?${query.toString()}`)).json(),
    );
    // The manager sees the agent's whole total while their own half stays empty.
    expect(metrics.data.meters.find(meter => meter.name === 'total_sessions')?.aggregate_value).toBe(1);
    expect(metrics.data.meters.find(meter => meter.name === 'total_sessions')?.created_by_me_aggregate_value).toBe(0);

    expect((await managerApp.request('/managed-session', jsonInit('PATCH', {}))).status).toBe(403);
    expect((await managerApp.request('/managed-session', { method: 'DELETE' })).status).toBe(403);
    expect((await managerApp.request('/managed-session/cancel', { method: 'POST' })).status).toBe(403);
  });

  it('does not let an agent-access role or a manager grant from the authorizer read other users sessions', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      name: 'access-only-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: 'access-only-external',
    });
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'access-only-session',
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });
    await sessionDeps.accessControlStore.createRoleGrants({
      tenant_id: 'default',
      grants: [
        {
          resource_type: 'agent',
          resource_id: agent.id,
          subject: { subject_type: 'user', subject_id: STANDALONE_REQUEST_CONTEXT.subject.id },
          role: 'agent-access',
        },
      ],
    });
    const managerOnlyAuthorizer: Authorizer = {
      listAgentsWithAccess: () =>
        Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: ['access-only-external'] }),
      canAccessAgent: () => Promise.resolve(true),
      getPermissions: async ({ resourceType, resourceIds }) => ({
        type: resourceType,
        permissions: Object.fromEntries(resourceIds.map(id => [id, []])),
      }),
    };
    const restrictedApp = new OpenAPIHono();
    restrictedApp.route(
      '/',
      createSessionsRouter({
        ...sessionDeps,
        requestReplyRouter: new RequestReplyRouter(),
        authorizer: managerOnlyAuthorizer,
        agentRolesEnabled: true,
      }),
    );

    expect((await restrictedApp.request('/access-only-session')).status).toBe(403);
    const listed = await restrictedApp.request('/');
    expect(ListSessionsResponseSchema.parse(await listed.json()).data.map(session => session.id)).not.toContain(
      'access-only-session',
    );
  });

  it('keeps the manager check for session reads while agent roles are off', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      name: 'flag-off-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: 'flag-off-external',
    });
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'flag-off-session',
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });
    await sessionDeps.accessControlStore.createRoleGrants({
      tenant_id: 'default',
      grants: [
        {
          resource_type: 'agent',
          resource_id: agent.id,
          subject: { subject_type: 'user', subject_id: STANDALONE_REQUEST_CONTEXT.subject.id },
          role: 'agent-session-viewer',
        },
      ],
    });
    const router = (authorizer: Authorizer) => {
      const flagOffApp = new OpenAPIHono();
      flagOffApp.route(
        '/',
        createSessionsRouter({ ...sessionDeps, requestReplyRouter: new RequestReplyRouter(), authorizer }),
      );
      return flagOffApp;
    };
    const base: Authorizer = {
      listAgentsWithAccess: () => Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: [] }),
      canAccessAgent: () => Promise.resolve(false),
      getPermissions: async ({ resourceType, resourceIds }) => ({
        type: resourceType,
        permissions: Object.fromEntries(resourceIds.map(id => [id, []])),
      }),
    };

    expect((await router(base).request('/flag-off-session')).status).toBe(403);
    const manager: Authorizer = {
      ...base,
      listAgentsWithAccess: () =>
        Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: ['flag-off-external'] }),
    };
    expect((await router(manager).request('/flag-off-session')).status).toBe(200);
  });

  it('hides tenant-wide metrics from a caller with no manage grant', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      name: 'unmanaged-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: 'unmanaged-agent-external',
    });
    for (const { session_id, subject_id } of [
      { session_id: 'unmanaged-own-session', subject_id: STANDALONE_REQUEST_CONTEXT.subject.id },
      { session_id: 'unmanaged-other-session', subject_id: 'someone-else' },
    ]) {
      await sessionStore.createSession({
        tenant_id: 'default',
        session_id,
        created_by_subject: { subject_id, subject_type: 'user', subject_display_name: subject_id },
        agent: { type: 'reference', id: agent.id, name: agent.name },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
    }
    const viewerAuthorizer: Authorizer = {
      // An `all` list scope with no manage right on the agent: the shape that OIDC deployments produce.
      listAgentsWithAccess: () => Promise.resolve({ kind: 'all' }),
      canAccessAgent: input => Promise.resolve(input.action !== 'manage'),
      getPermissions: ({ resourceType, resourceIds }) =>
        Promise.resolve({
          type: resourceType,
          permissions: Object.fromEntries(resourceIds.map(id => [id, []])),
        }),
    };
    const viewerApp = new OpenAPIHono();
    viewerApp.route(
      '/api/internal/metrics',
      createInternalMetricsRouter({
        sessionMetricsStore,
        resolveRequestContext: sessionDeps.resolveRequestContext,
        resolveAgentStore: sessionDeps.resolveAgentStore,
        authorizer: viewerAuthorizer,
      }),
    );
    const query = new URLSearchParams({
      agent_id: agent.id,
      start_timestamp: new Date(Date.now() - 60_000).toISOString(),
      end_timestamp: new Date(Date.now() + 60_000).toISOString(),
    });

    const meters = GetSessionMetricsMeterResponseSchema.parse(
      await (await viewerApp.request(`/api/internal/metrics/meters?${query.toString()}`)).json(),
    );

    expect(meters.data.meters.every(meter => meter.aggregate_value === null)).toBe(true);
    expect(meters.data.meters.find(meter => meter.name === 'total_sessions')?.created_by_me_aggregate_value).toBe(1);

    const chart = GetSessionMetricsChartDataResponseSchema.parse(
      await (
        await viewerApp.request(`/api/internal/metrics/charts-data?${query.toString()}&chart_name=sessions_over_time`)
      ).json(),
    );
    expect(chart.data.graphs[0]?.graph_lines[0]?.values.reduce((sum, point) => sum + point.value, 0)).toBe(1);
  });

  it('returns the static session metrics charts', async () => {
    const response = await app.request('/api/internal/metrics/charts');

    expect(response.status).toBe(200);
    const payload = GetSessionMetricsChartResponseSchema.parse(await response.json());
    expect(payload.data.charts).toHaveLength(3);
    expect(payload.data.charts.map(chart => chart.name)).toEqual([
      'sessions_over_time',
      'sessions_cost_over_time',
      'turns_over_time',
    ]);
  });

  it('rejects session metrics windows longer than 30 days', async () => {
    const query = new URLSearchParams({
      agent_id: 'agent-1',
      start_timestamp: '2026-01-01T00:00:00.000Z',
      end_timestamp: '2026-02-01T00:00:00.000Z',
    });

    const response = await app.request(`/api/internal/metrics/meters?${query.toString()}`);

    expect(response.status).toBe(400);
  });

  it("rejects access to another user's session on get/update/delete/cancel/events/artifacts and scopes list", async () => {
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'other-user-session',
      created_by_subject: { subject_id: 'someone-else', subject_type: 'user', subject_display_name: 'someone-else' },
      agent: { type: 'inline', spec: inlineSpec },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });

    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const json = (await created.json()) as {
      data: {
        id: string;
        created_by_subject: {
          subject_id: string;
          subject_type: string;
          subject_display_name: string;
        };
      };
    };
    expect(json.data.created_by_subject).toEqual({
      subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
      subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
      subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
    });

    const listed = await app.request('/');
    expect(listed.status).toBe(200);
    const listedJson = (await listed.json()) as {
      data: {
        id: string;
        created_by_subject: { subject_id: string };
      }[];
    };
    expect(listedJson.data.map(row => row.id)).toEqual([json.data.id]);
    expect(
      listedJson.data.every(row => row.created_by_subject.subject_id === STANDALONE_REQUEST_CONTEXT.subject.id),
    ).toBe(true);

    const forbiddenBody = { error: { message: 'Only the session creator can access this session' } };
    const forbiddenRequests: Array<[string, RequestInit | undefined]> = [
      ['/other-user-session', undefined],
      ['/other-user-session', jsonInit('PATCH', {})],
      ['/other-user-session', { method: 'DELETE' }],
      ['/other-user-session/cancel', { method: 'POST' }],
      ['/other-user-session/events', undefined],
      ['/other-user-session/artifacts', undefined],
      [
        '/other-user-session/turns/any-turn/events',
        jsonInit('POST', {
          events: [
            {
              type: 'user.tool_approval',
              thread_id: 'main',
              tool_call_id: 'tc-1',
              approval: { status: 'allow' },
            },
          ],
        }),
      ],
    ];
    for (const [path, init] of forbiddenRequests) {
      const forbidden = await app.request(path, init);
      expect(forbidden.status).toBe(403);
      expect(await forbidden.json()).toEqual(forbiddenBody);
    }

    expect((await app.request(`/${json.data.id}`)).status).toBe(200);
  });

  it('lists the artifacts of a session', async () => {
    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    const { data: session } = (await created.json()) as { data: { id: string } };
    const createArtifact = async ({ is_dir, total_bytes }: { is_dir?: boolean; total_bytes: number }) => {
      const artifactId = newId();
      await artifactStore.createVersion({
        tenant_id: 'default',
        artifact_id: artifactId,
        name: 'Report',
        files_metadata: {
          entry_point: 'index.html',
          total_bytes,
          root_path: 'uploads/report',
          ...(is_dir === undefined ? {} : { is_dir }),
        },
        created_by_subject: { subject_id: 'someone-else', subject_type: 'user', subject_display_name: 'someone-else' },
        created_by_session_id: session.id,
        created_by_agent_id: null,
      });
      return artifactId;
    };
    const fileId = await createArtifact({ total_bytes: 7 });
    const dirId = await createArtifact({ is_dir: true, total_bytes: 2048 });

    const listed = await app.request(`/${session.id}/artifacts`);
    expect(listed.status).toBe(200);
    const { data } = ListSessionArtifactsResponseSchema.parse(await listed.json());
    expect(data.map(a => [a.id, a.files_metadata.is_dir, a.files_metadata.size_bytes])).toEqual(
      expect.arrayContaining([
        [fileId, false, 7],
        [dirId, true, 2048],
      ]),
    );
    expect(data).toHaveLength(2);
    expect((await app.request('/missing-session/artifacts')).status).toBe(404);
  });

  it('POST /sessions/{id}/turns/{turn_id}/events mints ids for events', async () => {
    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const { data: session } = (await created.json()) as { data: { id: string } };
    await sessionStore.createTurn(
      makeCreateTurnInput({ sessionId: session.id, turnId: 'tip-1', activeExecutorId: configuration.EXECUTOR_ID }),
    );
    const send = jest.fn().mockImplementation(async function* (events: Parameters<TurnHandle['send']>[0]) {
      yield events;
    });
    jest.spyOn(sessionDeps.activeTurns, 'getTurnHandle').mockReturnValue({
      send,
      state: { status: 'running' },
      record: { active_executor_id: configuration.EXECUTOR_ID },
    } as unknown as TurnHandle);

    const res = await app.request(
      `/${session.id}/turns/tip-1/events`,
      jsonInit('POST', {
        events: [
          {
            type: 'user.tool_approval',
            thread_id: 'main',
            tool_call_id: 'tc-1',
            approval: { status: 'allow' },
          },
          {
            type: 'user.tool_approval_policy',
            policies: [
              {
                server_name: 'github',
                name: 'create_issue',
                policy: { type: 'allow_session' },
              },
            ],
          },
          {
            type: 'user.mcp_auth_continue',
          },
        ],
      }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      data: {
        id: string;
        created_at: string;
        type: string;
        thread_id?: string;
        tool_call_id?: string;
        approval?: { status: string };
        policies?: unknown[];
      }[];
    };
    expect(body.data).toHaveLength(3);
    expect(body.data[0]).toMatchObject({
      type: 'user.tool_approval',
      thread_id: 'main',
      tool_call_id: 'tc-1',
      approval: { status: 'allow' },
    });
    expect(body.data[0]?.id).toEqual(expect.any(String));
    expect(body.data[0]?.created_at).toEqual(expect.any(String));
    expect(body.data[1]).toMatchObject({
      type: 'user.tool_approval_policy',
      policies: [
        {
          server_name: 'github',
          name: 'create_issue',
          policy: { type: 'allow_session' },
        },
      ],
    });
    expect(body.data[2]).toMatchObject({ type: 'user.mcp_auth_continue' });
    expect(body.data[2]?.id).toEqual(expect.any(String));
    expect(body.data[2]?.created_at).toEqual(expect.any(String));
    expect(send).toHaveBeenCalledWith(body.data);
  });

  it('POST /sessions/{id}/turns/{turn_id}/events looks up the turn handle only after taking the turn lock', async () => {
    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const { data: session } = (await created.json()) as { data: { id: string } };
    await sessionStore.createTurn(
      makeCreateTurnInput({ sessionId: session.id, turnId: 'tip-1', activeExecutorId: configuration.EXECUTOR_ID }),
    );

    const registry = sessionDeps.activeTurns;
    const gate = Promise.withResolvers<undefined>();
    const holder = registry.withTurnLock({ sessionId: session.id, turnId: 'tip-1' }, () => gate.promise);

    const lockRequested = Promise.withResolvers<undefined>();
    const withTurnLock = registry.withTurnLock.bind(registry);
    jest.spyOn(registry, 'withTurnLock').mockImplementation((input, fn) => {
      lockRequested.resolve(undefined);
      return withTurnLock(input, fn);
    });
    const getTurnHandle = jest.spyOn(registry, 'getTurnHandle').mockReturnValue(undefined);

    const res = app.request(
      `/${session.id}/turns/tip-1/events`,
      jsonInit('POST', { events: [{ type: 'user.mcp_auth_continue' }] }),
    );
    await lockRequested.promise;
    expect(getTurnHandle).not.toHaveBeenCalled();

    gate.resolve(undefined);
    await holder;
    expect((await res).status).toBe(409);
    expect(getTurnHandle).toHaveBeenCalledTimes(1);
  });

  it('rejects PATCH agent on a named session', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'named-agent',
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
        instructions: 'from-registry',
      }),
      external_id: null,
    });

    const created = await app.request('/', jsonInit('POST', { agent: { name: agent.name } }));
    expect(created.status).toBe(201);
    const json = (await created.json()) as { data: { id: string } };

    const patchNamed = await app.request(
      `/${json.data.id}`,
      jsonInit('PATCH', { agent: { spec: { ...inlineSpec, instructions: 'nope' } } }),
    );
    expect(patchNamed.status).toBe(422);
  });

  it('opts into request-scoped resources when validating inline session specs', async () => {
    const resolvers = [resolveModelProviderStore, resolveMcpServerStore, resolveSkillStore];

    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    expectCalledWithAllowInlineResources(...resolvers);

    const { data } = (await created.json()) as { data: { id: string } };
    clearResolvers(...resolvers);

    const patched = await app.request(
      `/${data.id}`,
      jsonInit('PATCH', { agent: { spec: { ...inlineSpec, instructions: 'updated' } } }),
    );
    expect(patched.status).toBe(200);
    const patchedJson = (await patched.json()) as {
      data: { agent: { spec: { instructions?: string } } };
    };
    expect(patchedJson.data.agent.spec.instructions).toBe('updated');
    expectCalledWithAllowInlineResources(...resolvers);

    clearResolvers(...resolvers);
    const external = await app.request(
      '/api/internal/sessions/get-or-create-by-external-id',
      jsonInit('POST', { external_id: 'inline-create', agent: { spec: inlineSpec } }),
    );
    expect(external.status).toBe(201);
    expectCalledWithAllowInlineResources(...resolvers);
  });

  it('create and PATCH round-trip session metadata', async () => {
    const created = await app.request(
      '/',
      jsonInit('POST', { agent: { spec: inlineSpec }, metadata: { env: 'dev', ticket: 'T-1' } }),
    );
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as {
      data: { id: string; metadata: Record<string, string> };
    };
    expect(createdJson.data.metadata).toEqual({ env: 'dev', ticket: 'T-1' });

    const omitPatch = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', {}));
    expect(omitPatch.status).toBe(200);
    const omitJson = (await omitPatch.json()) as { data: { metadata: Record<string, string> } };
    expect(omitJson.data.metadata).toEqual({ env: 'dev', ticket: 'T-1' });

    const replace = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', { metadata: { env: 'prod' } }));
    expect(replace.status).toBe(200);
    const replaceJson = (await replace.json()) as { data: { metadata: Record<string, string> } };
    expect(replaceJson.data.metadata).toEqual({ env: 'prod' });

    const clear = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', { metadata: {} }));
    expect(clear.status).toBe(200);
    const clearJson = (await clear.json()) as { data: { metadata: Record<string, string> } };
    expect(clearJson.data.metadata).toEqual({});

    const omittedCreate = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(omittedCreate.status).toBe(201);
    const omittedJson = (await omittedCreate.json()) as { data: { metadata: Record<string, string> } };
    expect(omittedJson.data.metadata).toEqual({});
  });

  it('PATCH title renames a session and omission preserves it', async () => {
    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: string; title: string | null } };
    expect(data.title).toBeNull();

    const renamed = await app.request(`/${data.id}`, jsonInit('PATCH', { title: '  Acme onboarding  ' }));
    expect(renamed.status).toBe(200);
    const renamedJson = (await renamed.json()) as { data: { title: string | null } };
    expect(renamedJson.data.title).toBe('Acme onboarding');

    const omit = await app.request(`/${data.id}`, jsonInit('PATCH', {}));
    expect(omit.status).toBe(200);
    const omitJson = (await omit.json()) as { data: { title: string | null } };
    expect(omitJson.data.title).toBe('Acme onboarding');

    const got = await app.request(`/${data.id}`);
    expect(got.status).toBe(200);
    expect(((await got.json()) as { data: { title: string | null } }).data.title).toBe('Acme onboarding');
  });

  it('PATCH title works on named (reference) sessions', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'rename-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: null,
    });

    const created = await app.request('/', jsonInit('POST', { agent: { name: agent.name } }));
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: string } };

    const renamed = await app.request(`/${data.id}`, jsonInit('PATCH', { title: 'Customer A support' }));
    expect(renamed.status).toBe(200);
    const renamedJson = (await renamed.json()) as {
      data: { title: string | null; agent: { type: string } };
    };
    expect(renamedJson.data.title).toBe('Customer A support');
    expect(renamedJson.data.agent.type).toBe('reference');
  });

  it('rejects blank or over-limit session titles on PATCH', async () => {
    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: string } };

    const blank = await app.request(`/${data.id}`, jsonInit('PATCH', { title: '   ' }));
    expect(blank.status).toBe(400);

    const tooLong = await app.request(`/${data.id}`, jsonInit('PATCH', { title: 'x'.repeat(51) }));
    expect(tooLong.status).toBe(400);
  });

  it('rejects invalid session metadata on create', async () => {
    const tooLongKey = await app.request(
      '/',
      jsonInit('POST', {
        agent: { spec: inlineSpec },
        metadata: { ['k'.repeat(33)]: 'v' },
      }),
    );
    expect(tooLongKey.status).toBe(400);

    const badCharsetKey = await app.request(
      '/',
      jsonInit('POST', {
        agent: { spec: inlineSpec },
        metadata: { 'env[prod]': 'v' },
      }),
    );
    expect(badCharsetKey.status).toBe(400);

    const tooLongValue = await app.request(
      '/',
      jsonInit('POST', {
        agent: { spec: inlineSpec },
        metadata: { k: 'v'.repeat(129) },
      }),
    );
    expect(tooLongValue.status).toBe(400);
  });

  it('lists by metadata[key]=value containment and rejects bare metadata', async () => {
    const prod = await app.request(
      '/',
      jsonInit('POST', { agent: { spec: inlineSpec }, metadata: { env: 'prod', team: 'platform' } }),
    );
    expect(prod.status).toBe(201);
    const prodId = ((await prod.json()) as { data: { id: string } }).data.id;

    const staging = await app.request(
      '/',
      jsonInit('POST', { agent: { spec: inlineSpec }, metadata: { env: 'staging' } }),
    );
    expect(staging.status).toBe(201);
    const stagingId = ((await staging.json()) as { data: { id: string } }).data.id;

    const filtered = await app.request('/?metadata[env]=prod&metadata[team]=platform');
    expect(filtered.status).toBe(200);
    const filteredIds = ListSessionsResponseSchema.parse(await filtered.json()).data.map(session => session.id);
    expect(filteredIds).toContain(prodId);
    expect(filteredIds).not.toContain(stagingId);

    const bare = await app.request(`/?metadata=${encodeURIComponent(JSON.stringify({ env: 'prod' }))}`);
    expect(bare.status).toBe(400);
  });

  it('POST get-or-create-by-external-id is idempotent and 403s for another creator', async () => {
    const publicPath = await app.request(
      '/get-or-create-by-external-id',
      jsonInit('POST', { external_id: 'run-abc', agent: { spec: inlineSpec } }),
    );
    expect(publicPath.status).toBe(404);

    const created = await app.request(
      '/api/internal/sessions/get-or-create-by-external-id',
      jsonInit('POST', { external_id: 'run-abc', agent: { spec: inlineSpec } }),
    );
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as {
      data: { id: string; agent: { type: 'inline'; spec: { instructions?: string } } };
    };
    expect(createdJson.data.agent.spec.instructions).toBe('inline');

    const again = await app.request(
      '/api/internal/sessions/get-or-create-by-external-id',
      jsonInit('POST', {
        external_id: 'run-abc',
        agent: { spec: { ...inlineSpec, instructions: 'ignored-on-get' } },
      }),
    );
    expect(again.status).toBe(200);
    const againJson = (await again.json()) as {
      data: { id: string; agent: { type: 'inline'; spec: { instructions?: string } } };
    };
    expect(againJson.data.id).toBe(createdJson.data.id);
    expect(againJson.data.agent.spec.instructions).toBe('inline');

    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'someone-elses-session',
      created_by_subject: { subject_id: 'someone-else', subject_type: 'user', subject_display_name: 'someone-else' },
      agent: { type: 'inline', spec: inlineSpec },
      custom: null,
      metadata: {},
      external_id: 'run-theirs',
      source: null,
    });
    const forbidden = await app.request(
      '/api/internal/sessions/get-or-create-by-external-id',
      jsonInit('POST', { external_id: 'run-theirs', agent: { spec: inlineSpec } }),
    );
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({
      error: { message: 'Only the session creator can access this session' },
    });
  });

  it('get-or-create-by-external-id applies metadata on create only', async () => {
    const path = '/api/internal/sessions/get-or-create-by-external-id';
    const created = await app.request(
      path,
      jsonInit('POST', { external_id: 'run-meta', agent: { spec: inlineSpec }, metadata: { env: 'dev' } }),
    );
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as { data: { id: string; metadata: Record<string, string> } };
    expect(createdJson.data.metadata).toEqual({ env: 'dev' });

    const again = await app.request(
      path,
      jsonInit('POST', { external_id: 'run-meta', agent: { spec: inlineSpec }, metadata: { env: 'prod' } }),
    );
    expect(again.status).toBe(200);
    const againJson = (await again.json()) as { data: { id: string; metadata: Record<string, string> } };
    expect(againJson.data.id).toBe(createdJson.data.id);
    expect(againJson.data.metadata).toEqual({ env: 'dev' });

    const bare = await app.request(path, jsonInit('POST', { external_id: 'run-no-meta', agent: { spec: inlineSpec } }));
    expect(bare.status).toBe(201);
    const bareJson = (await bare.json()) as { data: { metadata: Record<string, string> } };
    expect(bareJson.data.metadata).toEqual({});
  });

  it('returns 404 when creating a session for a named agent the caller cannot use', async () => {
    deniedCanAccessAgent.mockClear();
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'forbidden-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: null,
    });

    const denyApp = new OpenAPIHono();
    const deniedDeps = {
      ...sessionDeps,
      requestReplyRouter: new RequestReplyRouter(),
      authorizer: denyAllAuthorizer,
    };
    denyApp.route('/', createSessionsRouter(deniedDeps));
    denyApp.route('/api/internal/sessions', createInternalSessionsRouter(deniedDeps));

    const created = await denyApp.request('/', jsonInit('POST', { agent: { name: agent.name } }));
    expect(created.status).toBe(404);
    expect(await created.json()).toEqual({ error: { message: `Agent not found: ${agent.name}` } });

    const getOrCreate = await denyApp.request(
      '/api/internal/sessions/get-or-create-by-external-id',
      jsonInit('POST', { external_id: 'denied-run', agent: { name: agent.name } }),
    );
    expect(getOrCreate.status).toBe(404);
    expect(await getOrCreate.json()).toEqual({ error: { message: `Agent not found: ${agent.name}` } });
    expect(deniedCanAccessAgent.mock.calls.map(([input]) => input.action)).toEqual(['use', 'use']);
  });

  it('still runs a stored web-search agent after the tenant turns web search off', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'web-search-agent',
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
        instructions: 'searches',
        config: { web_search: { enabled: true } },
      }),
      external_id: null,
    });
    await webSearchProviderStore.upsertProvider({
      tenant_id: 'default',
      manifest: { type: 'parallel', auth: { api_key: 'parallel-key' } },
    });

    await configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: false },
        memory: { enabled: false },
        auto_model_routing: { enabled: true, candidate_models: [] },
      },
    });
    try {
      // The agent was saved while web search was allowed, so its stored spec is grandfathered.
      const grandfathered = await app.request('/', jsonInit('POST', { agent: { name: agent.name } }));
      expect(grandfathered.status).toBe(201);

      // Newly asking for web search in an inline spec is still refused.
      const blocked = await app.request(
        '/',
        jsonInit('POST', {
          agent: { spec: { ...inlineSpec, config: { ...inlineSpec.config, web_search: { enabled: true } } } },
        }),
      );
      expect(blocked.status).toBe(422);
    } finally {
      await configurationStore.upsertConfiguration({
        tenant_id: 'default',
        manifest: {
          web_search: { enabled: true },
          memory: { enabled: false },
          auto_model_routing: { enabled: true, candidate_models: [] },
        },
      });
    }

    const allowed = await app.request('/', jsonInit('POST', { agent: { name: agent.name } }));
    expect(allowed.status).toBe(201);
  });

  it('validates a named agent spec the same way it validates an inline one', async () => {
    const agent = await agentStore.createAgent({
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'stale-model-agent',
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'anthropic/model-that-was-removed' },
        instructions: 'test',
      }),
      external_id: null,
    });

    const created = await app.request('/', jsonInit('POST', { agent: { name: agent.name } }));
    expect(created.status).toBe(422);
  });

  it('rejects create bodies that mix name and AgentSpec fields', async () => {
    const both = await app.request('/', jsonInit('POST', { agent: { name: 'named-agent', ...inlineSpec } }));
    expect(both.status).toBe(400);
  });
});
