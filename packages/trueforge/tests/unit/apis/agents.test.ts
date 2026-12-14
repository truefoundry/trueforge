import { createAgentsRouter } from '../../../src/apis/agents';
import { TrueForgeAuthorizer, type AgentListAccess, type Authorizer } from '../../../src/auth/authorizer';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import configuration from '../../../src/config';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteMemoryProviderStore } from '../../../src/db/sqlite/memory-provider-store/SqliteMemoryProviderStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSkillStore } from '../../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteWebSearchProviderStore } from '../../../src/db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore';
import { ListAgentsResponseSchema } from '../../../src/schemas/agent';
import { noModelRouting } from '../modelRoutingHelpers';

const modelProvider = {
  type: 'anthropic' as const,
  base_url: 'https://api.anthropic.com/v1',
  auth: { api_key: 'sk-ant-secret' },
  models: [
    {
      model_id: 'claude-sonnet-4-6',
      name: 'claude-sonnet-4-6',
      properties: { context_length: 200000, max_output_tokens: 32768 },
    },
  ],
};

const manifest = {
  model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
  instructions: 'Be helpful.',
  config: {
    context_management: {
      compaction: {
        enabled: true,
        trigger: { type: 'input_tokens', value: 80_000 },
      },
    },
  },
};

const writeBody = {
  name: 'research',
  description: 'Research helper.',
  manifest,
};

const updateBody = {
  description: 'Updated research agent.',
  manifest: {
    model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
    instructions: 'Updated instructions.',
  },
};

type WireAgent = {
  id: string;
  name: string;
  description: string;
  manifest: {
    model: { type: 'fixed'; name: string };
    instructions?: string;
    config?: {
      context_management?: {
        compaction?: { enabled: boolean; trigger?: { type: 'input_tokens'; value: number } };
      };
    };
  };
};

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

const deniedListAgentAccess = jest.fn(
  (_input: Parameters<Authorizer['listAgentAccess']>[0]): Promise<AgentListAccess> =>
    Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: [] }),
);
const deniedCanAccessAgent = jest.fn((_input: Parameters<Authorizer['canAccessAgent']>[0]) => Promise.resolve(false));
const denyAllAuthorizer: Authorizer = {
  listAgentAccess: deniedListAgentAccess,
  canAccessAgent: deniedCanAccessAgent,
  getPermissions: async ({ resourceType, resourceIds }) => ({
    type: resourceType,
    permissions: Object.fromEntries(resourceIds.map(id => [id, []])),
  }),
};

describe('agents router', () => {
  let router: ReturnType<typeof createAgentsRouter>;
  let deniedRouter: ReturnType<typeof createAgentsRouter>;
  let sandboxEnvironmentStore: SqliteSandboxEnvironmentStore;
  let sandboxProviderStore: SqliteSandboxProviderStore;
  let webSearchProviderStore: SqliteWebSearchProviderStore;
  let memoryProviderStore: SqliteMemoryProviderStore;
  let configurationStore: SqliteConfigurationStore;
  let channelStore: SqliteChannelStore;

  beforeAll(async () => {
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    sandboxEnvironmentStore = new SqliteSandboxEnvironmentStore(db);
    sandboxProviderStore = new SqliteSandboxProviderStore(db);
    webSearchProviderStore = new SqliteWebSearchProviderStore(db);
    memoryProviderStore = new SqliteMemoryProviderStore(db);
    configurationStore = new SqliteConfigurationStore(db);
    const modelProviderStore = new SqliteModelProviderStore(db);
    await modelProviderStore.upsertProvider({ tenant_id: 'default', name: 'anthropic', manifest: modelProvider });
    const agentStore = new SqliteAgentStore(db);
    channelStore = new SqliteChannelStore(db);
    router = createAgentsRouter({
      resolveModelRouting: noModelRouting,
      resolveAgentStore: () => agentStore,
      resolveModelProviderStore: () => modelProviderStore,
      resolveMcpServerStore: () => new SqliteMcpServerStore(db),
      resolveSkillStore: () => new SqliteSkillStore(db),
      sandboxProviderStore,
      sandboxEnvironmentStore,
      webSearchProviderStore,
      memoryProviderStore,
      configurationStore,
      withTransaction: callback => db.transaction().execute(callback),
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      authorizer: new TrueForgeAuthorizer(),
      channelStore,
    });
    deniedRouter = createAgentsRouter({
      resolveModelRouting: noModelRouting,
      resolveAgentStore: () => agentStore,
      resolveModelProviderStore: () => modelProviderStore,
      resolveMcpServerStore: () => new SqliteMcpServerStore(db),
      resolveSkillStore: () => new SqliteSkillStore(db),
      sandboxProviderStore,
      sandboxEnvironmentStore,
      webSearchProviderStore,
      memoryProviderStore,
      configurationStore,
      withTransaction: callback => db.transaction().execute(callback),
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      authorizer: denyAllAuthorizer,
      channelStore,
    });
  });

  it('POST returns a wrapped Agent; PUT by immutable id keeps the same id', async () => {
    const created = await router.request('/', jsonInit('POST', { ...writeBody, description: '  Research helper.  ' }));
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as { data: WireAgent };
    expect(createdJson.data.id.length).toBeGreaterThan(0);
    expect(createdJson.data).toMatchObject({
      name: 'research',
      description: 'Research helper.',
      manifest: {
        model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
        instructions: 'Be helpful.',
        config: {
          context_management: {
            compaction: {
              enabled: true,
              trigger: { type: 'input_tokens', value: 80_000 },
            },
          },
        },
      },
    });
    expect(createdJson.data).not.toHaveProperty('metadata');

    const updated = await router.request(`/${createdJson.data.id}`, jsonInit('PUT', updateBody));
    expect(updated.status).toBe(200);
    const updatedJson = (await updated.json()) as { data: WireAgent };
    expect(updatedJson.data.id).toBe(createdJson.data.id);
    expect(updatedJson.data.name).toBe('research');
    expect(updatedJson.data.description).toBe('Updated research agent.');
    expect(updatedJson.data.manifest.instructions).toBe('Updated instructions.');
    expect(updatedJson.data).not.toHaveProperty('metadata');
  });

  it('PUT with only manifest keeps the stored description', async () => {
    const created = await router.request(
      '/',
      jsonInit('POST', { ...writeBody, name: 'keep-desc', description: 'Keep me.' }),
    );
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as { data: WireAgent };

    const updated = await router.request(`/${createdJson.data.id}`, jsonInit('PUT', { manifest: updateBody.manifest }));
    expect(updated.status).toBe(200);
    const updatedJson = (await updated.json()) as { data: WireAgent };
    expect(updatedJson.data.description).toBe('Keep me.');
    expect(updatedJson.data.manifest.instructions).toBe('Updated instructions.');
  });

  it('PUT rejects metadata in the request body', async () => {
    const created = await router.request('/', jsonInit('POST', { ...writeBody, name: 'no-meta' }));
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as { data: WireAgent };

    const put = await router.request(`/${createdJson.data.id}`, jsonInit('PUT', { ...updateBody, metadata: {} }));
    expect(put.status).toBe(400);
  });

  it('GET and PUT return 404 for unknown ids', async () => {
    const get = await router.request('/missing-agent-id');
    expect(get.status).toBe(404);

    const put = await router.request('/missing-agent-id', jsonInit('PUT', updateBody));
    expect(put.status).toBe(404);

    const snippets = await router.request('/missing-agent-id/code-snippets');
    expect(snippets.status).toBe(404);
  });

  it('GET code-snippets returns snippets for an existing agent', async () => {
    const created = await router.request('/', jsonInit('POST', { ...writeBody, name: 'snippet-bot' }));
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as { data: WireAgent };

    const response = await router.request(`/${createdJson.data.id}/code-snippets`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        base_url: string;
        snippets: Array<{ language: string; sample_code: { stream: string; non_stream: string } }>;
      };
    };
    expect(body.data.base_url).toBe(
      configuration.PUBLIC_BASE_URL
        ? new URL(new URL(configuration.PUBLIC_BASE_URL).pathname, 'http://localhost').href
        : 'http://localhost',
    );
    expect(body.data.snippets.map(snippet => snippet.language)).toEqual(['typescript', 'python']);
    const python = body.data.snippets.find(snippet => snippet.language === 'python');
    const typescript = body.data.snippets.find(snippet => snippet.language === 'typescript');
    expect(python?.sample_code.stream).toContain('create_turn_stream');
    expect(python?.sample_code.stream).toContain('merge_event_delta');
    expect(python?.sample_code.non_stream).toContain('create_turn');
    expect(typescript?.sample_code.stream).toContain('mergeEventDelta');
    for (const snippet of body.data.snippets) {
      expect(snippet.sample_code.stream).not.toContain('USER_API_KEY');
      expect(snippet.sample_code.non_stream).not.toContain('USER_API_KEY');
    }

    const overridden = await router.request(
      `/${createdJson.data.id}/code-snippets?base_url=${encodeURIComponent('https://sample.com/trueforge')}`,
    );
    expect(overridden.status).toBe(200);
    const overriddenBody = (await overridden.json()) as { data: { base_url: string } };
    expect(overriddenBody.data.base_url).toBe('https://sample.com/trueforge');
  });

  it('DELETE removes an agent by id and returns 404 when already gone', async () => {
    const created = await router.request('/', jsonInit('POST', { ...writeBody, name: 'deletable' }));
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: string } };

    const deleted = await router.request(`/${data.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({});

    expect((await router.request(`/${data.id}`)).status).toBe(404);
    const deletedAgain = await router.request(`/${data.id}`, { method: 'DELETE' });
    expect(deletedAgain.status).toBe(404);
  });

  it('DELETE is rejected while the agent has an active channel; paused channels go with the agent', async () => {
    const created = await router.request('/', jsonInit('POST', { ...writeBody, name: 'slack-bound' }));
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: string; name: string } };
    const channelManifest = {
      type: 'slack' as const,
      app_id: 'A0SLACKBOUND',
      signing_secret: 'test-signing-secret',
      bot_token: 'xoxb-test',
      status: 'active' as const,
    };
    const channel = await channelStore.createChannel({
      tenant_id: 'default',
      agent_id: data.id,
      agent_name: data.name,
      name: 'slack',
      manifest: channelManifest,
      created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
    });

    const blocked = await router.request(`/${data.id}`, { method: 'DELETE' });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({
      error: { message: 'Agent has active channels (slack); pause or delete them first' },
    });

    await channelStore.updateChannel({
      tenant_id: 'default',
      id: channel.id,
      name: 'slack',
      manifest: { ...channelManifest, status: 'paused' },
    });
    const deleted = await router.request(`/${data.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(await channelStore.getChannel({ tenant_id: 'default', id: channel.id })).toBeUndefined();
  });

  it('PUT rejects a spec that cannot run from a channel while the agent has an active channel', async () => {
    const channelReady = {
      model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
      instructions: 'Be helpful.',
      config: { generative_ui: { enabled: false }, ask_user_questions: { enabled: false } },
    };
    const needsUi = { ...channelReady, config: { ...channelReady.config, generative_ui: { enabled: true } } };
    const created = await router.request(
      '/',
      jsonInit('POST', { ...writeBody, name: 'slack-ready', manifest: channelReady }),
    );
    const { data } = (await created.json()) as { data: { id: string; name: string } };
    const channelManifest = {
      type: 'slack' as const,
      app_id: 'A0SLACKREADY',
      signing_secret: 'test-signing-secret',
      bot_token: 'xoxb-test',
      status: 'active' as const,
    };
    const channel = await channelStore.createChannel({
      tenant_id: 'default',
      agent_id: data.id,
      agent_name: data.name,
      name: 'slack',
      manifest: channelManifest,
      created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
    });

    const blocked = await router.request(`/${data.id}`, jsonInit('PUT', { manifest: needsUi }));
    expect(blocked.status).toBe(422);
    const { error } = (await blocked.json()) as { error: { message: string } };
    expect(error.message).toContain('Generative UI');

    const stillReady = await router.request(
      `/${data.id}`,
      jsonInit('PUT', { manifest: { ...channelReady, instructions: 'Still fine.' } }),
    );
    expect(stillReady.status).toBe(200);

    await channelStore.updateChannel({
      tenant_id: 'default',
      id: channel.id,
      name: 'slack',
      manifest: { ...channelManifest, status: 'paused' },
    });
    expect((await router.request(`/${data.id}`, jsonInit('PUT', { manifest: needsUi }))).status).toBe(200);
  });

  it('POST rejects invalid bodies, unknown models, and duplicate names', async () => {
    const badName = await router.request('/', jsonInit('POST', { ...writeBody, name: 'Not A Name' }));
    expect(badName.status).toBe(400);

    const dotted = await router.request('/', jsonInit('POST', { ...writeBody, name: 'my.agent' }));
    expect(dotted.status).toBe(400);

    const underscored = await router.request('/', jsonInit('POST', { ...writeBody, name: 'my_agent' }));
    expect(underscored.status).toBe(400);

    const reservedTfg = await router.request('/', jsonInit('POST', { ...writeBody, name: 'tfg' }));
    expect(reservedTfg.status).toBe(400);

    const reservedTrueforge = await router.request('/', jsonInit('POST', { ...writeBody, name: 'trueforge' }));
    expect(reservedTrueforge.status).toBe(400);

    const unknownModel = await router.request(
      '/',
      jsonInit('POST', {
        name: 'other',
        description: 'Other agent.',
        manifest: { ...manifest, model: { type: 'fixed', name: 'missing/model' } },
      }),
    );
    expect(unknownModel.status).toBe(422);

    const blankDescription = await router.request(
      '/',
      jsonInit('POST', { ...writeBody, name: 'blank-desc', description: '   ' }),
    );
    expect(blankDescription.status).toBe(400);

    const missingDescription = await router.request('/', jsonInit('POST', { name: 'no-desc', manifest }));
    expect(missingDescription.status).toBe(400);

    const first = await router.request('/', jsonInit('POST', { ...writeBody, name: 'alpha' }));
    expect(first.status).toBe(201);

    const clash = await router.request('/', jsonInit('POST', { ...writeBody, name: 'alpha' }));
    expect(clash.status).toBe(409);
  });

  it('lists, gets, updates, and deletes as not found when the authorizer denies the agent', async () => {
    deniedListAgentAccess.mockClear();
    deniedCanAccessAgent.mockClear();
    const created = await router.request('/', jsonInit('POST', { ...writeBody, name: 'denied-agent' }));
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: string } };

    const listed = await deniedRouter.request('/');
    expect(listed.status).toBe(200);
    expect(ListAgentsResponseSchema.parse(await listed.json())).toEqual({
      data: [],
      pagination: { limit: 50 },
    });

    expect((await deniedRouter.request(`/${data.id}`)).status).toBe(404);
    expect((await deniedRouter.request(`/${data.id}/code-snippets`)).status).toBe(404);
    expect((await deniedRouter.request(`/${data.id}`, jsonInit('PUT', updateBody))).status).toBe(404);
    expect((await deniedRouter.request(`/${data.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await router.request(`/${data.id}`)).status).toBe(200);
    expect(deniedListAgentAccess.mock.calls.map(([input]) => input.action)).toEqual(['read']);
    expect(deniedCanAccessAgent.mock.calls.map(([input]) => input.action)).toEqual([
      'read',
      'read',
      'manage',
      'delete',
    ]);
  });

  it('POST returns 403 and stores nothing when the caller lacks tenant agent CREATE', async () => {
    const denied = await deniedRouter.request('/', jsonInit('POST', { ...writeBody, name: 'no-create' }));
    expect(denied.status).toBe(403);

    const listed = await router.request('/?agent_name=no-create');
    expect(ListAgentsResponseSchema.parse(await listed.json()).data).toEqual([]);
  });

  it('lists agents with pagination envelope and rejects an invalid page_token', async () => {
    const charlie = await router.request('/', jsonInit('POST', { ...writeBody, name: 'aaa-list-charlie' }));
    const alpha = await router.request('/', jsonInit('POST', { ...writeBody, name: 'aaa-list-alpha' }));
    const bravo = await router.request('/', jsonInit('POST', { ...writeBody, name: 'aaa-list-bravo' }));
    expect(charlie.status).toBe(201);
    expect(alpha.status).toBe(201);
    expect(bravo.status).toBe(201);

    const first = await router.request('/?limit=2');
    expect(first.status).toBe(200);
    const firstBody = ListAgentsResponseSchema.parse(await first.json());
    expect(firstBody.data.map(agent => agent.name).sort()).toEqual(['aaa-list-alpha', 'aaa-list-bravo']);
    expect(firstBody.pagination.limit).toBe(2);
    expect(firstBody.pagination.next_page_token).toEqual(expect.any(String));

    const second = await router.request(
      `/?limit=2&page_token=${encodeURIComponent(firstBody.pagination.next_page_token ?? '')}`,
    );
    expect(second.status).toBe(200);
    const secondBody = ListAgentsResponseSchema.parse(await second.json());
    expect(secondBody.data[0]?.name).toBe('aaa-list-charlie');
    expect(secondBody.pagination.previous_page_token).toEqual(expect.any(String));

    const badToken = await router.request('/?page_token=not-a-token');
    expect(badToken.status).toBe(400);
  });

  it('lists agents filtered by agent_name substring case-insensitively', async () => {
    const alpha = await router.request('/', jsonInit('POST', { ...writeBody, name: 'zzz-filter-alpha-bot' }));
    const bravo = await router.request('/', jsonInit('POST', { ...writeBody, name: 'zzz-filter-bravo-bot' }));
    const other = await router.request('/', jsonInit('POST', { ...writeBody, name: 'zzz-filter-unrelated' }));
    expect(alpha.status).toBe(201);
    expect(bravo.status).toBe(201);
    expect(other.status).toBe(201);

    const matched = await router.request('/?agent_name=FILTER-ALPHA');
    expect(matched.status).toBe(200);
    const matchedBody = ListAgentsResponseSchema.parse(await matched.json());
    expect(matchedBody.data.map(agent => agent.name)).toEqual(['zzz-filter-alpha-bot']);

    const both = await router.request('/?agent_name=zzz-filter');
    expect(both.status).toBe(200);
    const bothBody = ListAgentsResponseSchema.parse(await both.json());
    expect(bothBody.data.map(agent => agent.name).sort()).toEqual([
      'zzz-filter-alpha-bot',
      'zzz-filter-bravo-bot',
      'zzz-filter-unrelated',
    ]);
  });

  it('POST rejects sandbox.enabled without environment_name when Daytona is configured', async () => {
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
    const res = await router.request(
      '/',
      jsonInit('POST', {
        ...writeBody,
        name: 'missing-env-agent',
        manifest: {
          ...manifest,
          config: { sandbox: { enabled: true } },
        },
      }),
    );
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('sandbox.environment_name is required when sandbox is enabled');
  });

  it('PUT rejects an agent that still names a now-disabled sandbox environment', async () => {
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
    await sandboxEnvironmentStore.upsertEnvironment({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      name: 'retiring-env',
      description: '',
      created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
      synced_secrets: [],
      buildVersion: () =>
        Promise.resolve({
          version: 1,
          manifest: {
            name: 'retiring-env',
            resources: { cpu: 1, memory: 1, disk: 3 },
            type: 'daytona' as const,
            sandbox_provider: 'daytona' as const,
          },
          status: 'ready' as const,
          status_reason: null,
          external_ref: 'snapshot-1',
          created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
        }),
    });
    const pinnedManifest = {
      ...manifest,
      config: { sandbox: { enabled: true, environment_name: 'retiring-env' } },
    };
    const created = await router.request(
      '/',
      jsonInit('POST', { ...writeBody, name: 'pinned-env-agent', manifest: pinnedManifest }),
    );
    expect(created.status).toBe(201);
    const { data: agent } = (await created.json()) as { data: { id: string } };

    await sandboxEnvironmentStore.setEnvironmentEnabled({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      name: 'retiring-env',
      enabled: false,
    });

    const res = await router.request(
      `/${agent.id}`,
      jsonInit('PUT', { description: 'Updated.', manifest: pinnedManifest }),
    );
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('disabled and cannot be selected');
  });

  it('PUT rejects keeping web_search on after the tenant disables it', async () => {
    await webSearchProviderStore.upsertProvider({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      manifest: { type: 'parallel', auth: { api_key: 'parallel-key' } },
    });
    await configurationStore.upsertConfiguration({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      manifest: {
        web_search: { enabled: true },
        memory: { enabled: false },
        auto_model_routing: { enabled: true, candidate_models: [] },
      },
    });
    const webSearchManifest = {
      ...manifest,
      config: { web_search: { enabled: true } },
    };
    const created = await router.request(
      '/',
      jsonInit('POST', { ...writeBody, name: 'web-search-agent', manifest: webSearchManifest }),
    );
    expect(created.status).toBe(201);
    const { data: agent } = (await created.json()) as { data: { id: string } };

    await configurationStore.upsertConfiguration({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      manifest: {
        web_search: { enabled: false },
        memory: { enabled: false },
        auto_model_routing: { enabled: true, candidate_models: [] },
      },
    });

    const res = await router.request(
      `/${agent.id}`,
      jsonInit('PUT', { description: 'Updated.', manifest: webSearchManifest }),
    );
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('web_search cannot be enabled because it is disabled for this tenant');
  });

  it('PUT rejects keeping memory on after the tenant disables it', async () => {
    await memoryProviderStore.upsertProvider({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      manifest: { type: 'zep', auth: { api_key: 'zep-test-key' } },
    });
    await configurationStore.upsertConfiguration({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      manifest: {
        web_search: { enabled: false },
        memory: { enabled: true },
        auto_model_routing: { enabled: true, candidate_models: [] },
      },
    });
    const memoryManifest = {
      ...manifest,
      config: { memory: { enabled: true } },
    };
    const created = await router.request(
      '/',
      jsonInit('POST', { ...writeBody, name: 'memory-agent', manifest: memoryManifest }),
    );
    expect(created.status).toBe(201);
    const { data: agent } = (await created.json()) as { data: { id: string } };

    await configurationStore.upsertConfiguration({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      manifest: {
        web_search: { enabled: false },
        memory: { enabled: false },
        auto_model_routing: { enabled: true, candidate_models: [] },
      },
    });

    const res = await router.request(
      `/${agent.id}`,
      jsonInit('PUT', { description: 'Updated.', manifest: memoryManifest }),
    );
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('memory cannot be enabled because it is disabled for this tenant');
  });
});
