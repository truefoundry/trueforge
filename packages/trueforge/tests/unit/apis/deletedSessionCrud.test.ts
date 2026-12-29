import { OpenAPIHono } from '@hono/zod-openapi';
import { AgentSpecSchema, Sessions } from '@truefoundry/trueforge-core/agent-session';
import { RequestReplyRouter } from '@truefoundry/trueforge-core/request-reply';
import { createClient } from 'redis';
import { createLogger } from 'winston';
import { createSessionsRouter } from '../../../src/apis/sessions';
import { createTurnsRouter } from '../../../src/apis/turns';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { EmptyCapabilitiesStore } from '../../../src/db/capabilitiesStore';
import { McpServerWithAuthStore } from '../../../src/db/McpServerWithAuthStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteArtifactStore } from '../../../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteFileStore } from '../../../src/db/sqlite/file-store/SqliteFileStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteMemoryProviderStore } from '../../../src/db/sqlite/memory-provider-store/SqliteMemoryProviderStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSkillStore } from '../../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteOAuthTokenStore } from '../../../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import { SqliteWebSearchProviderStore } from '../../../src/db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore';
import { EmptyUserStore } from '../../../src/db/userStore';
import { ActiveTurnRegistry } from '../../../src/runtime/activeTurns';
import { EventSubscriptionRegistry } from '../../../src/runtime/event-subscription/index.js';
import { ListSessionsResponseSchema } from '../../../src/schemas/session';
import { noModelRouting } from '../modelRoutingHelpers';

describe('public CRUD after session deletion', () => {
  it('returns not found for session and turn operations', async () => {
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    const sessionStore = new SqliteSessionStore(db);
    const sessions = new Sessions({ sessionStore });
    const activeTurns = new ActiveTurnRegistry({ logger: createLogger({ silent: true }) });
    const modelProviderStore = new SqliteModelProviderStore(db);
    const tokenStore = new SqliteOAuthTokenStore(db);
    const mcpServerStore = new McpServerWithAuthStore({
      store: new SqliteMcpServerStore(db),
      tokenStore,
      clientName: 'test-client',
    });
    const skillStore = new SqliteSkillStore(db);
    const agentStore = new SqliteAgentStore(db);
    const sandboxProviderStore = new SqliteSandboxProviderStore(db);
    const sandboxEnvironmentStore = new SqliteSandboxEnvironmentStore(db);
    const webSearchProviderStore = new SqliteWebSearchProviderStore(db);
    const memoryProviderStore = new SqliteMemoryProviderStore(db);
    const configurationStore = new SqliteConfigurationStore(db);
    const app = new OpenAPIHono();

    app.route(
      '/',
      createSessionsRouter({
        fileStore: new SqliteFileStore(db),
        resolveModelRouting: noModelRouting,
        accessControlStore: new SqliteAccessControlStore(db),
        activeTurns,
        artifactStore: new SqliteArtifactStore(db),
        authorizer: new TrueForgeAuthorizer(),
        logger: createLogger({ silent: true }),
        redis: createClient(),
        requestReplyRouter: new RequestReplyRouter(),
        resolveAgentStore: () => agentStore,
        resolveMcpServerStore: () => mcpServerStore,
        resolveModelProviderStore: () => modelProviderStore,
        resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
        resolveSkillStore: () => skillStore,
        sandboxEnvironmentStore,
        sandboxProviderStore,
        sessions,
        sessionStore,
        userStore: new EmptyUserStore(),
        webSearchProviderStore,
        memoryProviderStore,
        configurationStore,
        withTransaction: callback => db.transaction().execute(callback),
      }),
    );
    app.route(
      '/',
      createTurnsRouter({
        fileStore: new SqliteFileStore(db),
        resolveModelRouting: noModelRouting,
        activeTurns,
        authorizer: new TrueForgeAuthorizer(),
        eventSubscriptions: new EventSubscriptionRegistry(undefined),
        logger: createLogger({ silent: true }),
        requestReplyRouter: new RequestReplyRouter(),
        resolveAgentStore: () => agentStore,
        resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
        resolveTurnExecutionStores: () =>
          Promise.resolve({
            agentStore,
            capabilitiesStore: new EmptyCapabilitiesStore(),
            modelProviderStore,
            mcpServerStore,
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

    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 's1',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      agent: {
        type: 'inline',
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
        }),
      },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });
    expect((await app.request('/s1', { method: 'DELETE' })).status).toBe(204);

    const requests = [
      app.request('/s1'),
      app.request('/s1', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      app.request('/s1/events'),
      app.request('/s1/cancel', { method: 'POST' }),
      app.request('/s1/turns'),
      app.request('/s1/turns/turn-1'),
      app.request('/s1/turns/turn-1/events'),
      app.request('/s1/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          input: [{ type: 'user.message', content: 'hello' }],
        }),
      }),
    ];

    for (const response of await Promise.all(requests)) {
      expect(response.status).toBe(404);
    }

    const listed = await app.request('/');
    expect(listed.status).toBe(200);
    expect(ListSessionsResponseSchema.parse(await listed.json()).data).toEqual([]);
    expect((await app.request('/s1', { method: 'DELETE' })).status).toBe(204);
  });
});
