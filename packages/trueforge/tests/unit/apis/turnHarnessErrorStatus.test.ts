import { OpenAPIHono } from '@hono/zod-openapi';
import type { Sessions } from '@truefoundry/trueforge-core/agent-session';
import { AgentHarnessError } from '@truefoundry/trueforge-core/core';
import { RequestReplyRouter } from '@truefoundry/trueforge-core/request-reply';
import { createLogger } from 'winston';
import { createTurnsRouter } from '../../../src/apis/turns';
import { createAppErrorHandler } from '../../../src/app';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { EmptyCapabilitiesStore } from '../../../src/db/capabilitiesStore';
import { McpServerWithAuthStore } from '../../../src/db/McpServerWithAuthStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteFileStore } from '../../../src/db/sqlite/file-store/SqliteFileStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSkillStore } from '../../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteOAuthTokenStore } from '../../../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import { SqliteWebSearchProviderStore } from '../../../src/db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore';
import { ActiveTurnRegistry } from '../../../src/runtime/activeTurns';
import { EventSubscriptionRegistry } from '../../../src/runtime/event-subscription/index.js';
import { noModelRouting } from '../modelRoutingHelpers';

async function postTurnRejectingWith(error: AgentHarnessError): Promise<Response> {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const modelProviderStore = new SqliteModelProviderStore(db);
  const tokenStore = new SqliteOAuthTokenStore(db);
  await modelProviderStore.upsertProvider({
    tenant_id: 'default',
    name: 'test-provider',
    manifest: {
      type: 'custom',
      name: 'test-provider',
      base_url: 'https://llm.test.example.com/v1',
      auth: { api_key: 'sk-test' },
      models: [
        {
          model_id: 'test-model',
          name: 'test-model',
          properties: { context_length: 128000, max_output_tokens: 4096 },
        },
      ],
    },
  });

  const sessions = {
    get: () =>
      Promise.resolve({
        session_id: 's1',
        tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
        agent_spec: { model: { type: 'fixed', name: 'test-provider/test-model' } },
        record: {
          last_turn_details: null,
          created_by_subject: {
            subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
            subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
            subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
          },
          agent: { type: 'inline', spec: { model: { type: 'fixed', name: 'test-provider/test-model' } } },
        },
        createTurn: () => Promise.reject(error),
      }),
  } as unknown as Sessions;

  const app = new OpenAPIHono();
  app.onError(createAppErrorHandler({ logger: createLogger({ silent: true }) }));
  app.route(
    '/',
    createTurnsRouter({
      fileStore: new SqliteFileStore(db),
      resolveModelRouting: noModelRouting,
      activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
      authorizer: new TrueForgeAuthorizer(),
      eventSubscriptions: new EventSubscriptionRegistry(undefined),
      logger: createLogger({ silent: true }),
      requestReplyRouter: new RequestReplyRouter(),
      resolveAgentStore: () => new SqliteAgentStore(db),
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      resolveTurnExecutionStores: () =>
        Promise.resolve({
          agentStore: new SqliteAgentStore(db),
          capabilitiesStore: new EmptyCapabilitiesStore(),
          modelProviderStore,
          mcpServerStore: new McpServerWithAuthStore({
            store: new SqliteMcpServerStore(db),
            tokenStore,
            clientName: 'test-client',
          }),
          skillStore: new SqliteSkillStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          webSearchProviderStore: new SqliteWebSearchProviderStore(db),
          configurationStore: new SqliteConfigurationStore(db),
          memory: undefined,
        }),
      sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
      sandboxProviderStore: new SqliteSandboxProviderStore(db),
      sessions,
      sessionStore: new SqliteSessionStore(db),
      channelStore: new SqliteChannelStore(db),
      accessControlStore: new SqliteAccessControlStore(db),
    }),
  );

  return app.request('/s1/turns', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      input: [{ type: 'user.message', content: 'hello' }],
    }),
  });
}

describe('harness rejections on POST /{session_id}/turns', () => {
  it.each([
    ['agent_sandbox_required', 422],
    ['invalid_send_input', 422],
    ['tool_name_collision', 422],
    ['auto_model_unavailable', 422],
    ['invalid_file_input', 400],
  ] as const)('maps %s to %i', async (code, status) => {
    const response = await postTurnRejectingWith(new AgentHarnessError(code, 'rejected'));
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: { message: 'rejected' } });
  });

  it('keeps capability state failures as internal errors', async () => {
    const response = await postTurnRejectingWith(new AgentHarnessError('capability_state_error', 'rejected'));
    expect(response.status).toBe(500);
  });
});
