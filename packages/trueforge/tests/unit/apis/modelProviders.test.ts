import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { configureOutboundUrlGuard } from '@truefoundry/trueforge-core/core';
import winston from 'winston';
import { createCatalogRouter } from '../../../src/apis/catalog';
import { createModelsRouter } from '../../../src/apis/models';
import { createSettingsRouter } from '../../../src/apis/settings';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { DecisionModelCatalog } from '../../../src/catalog/DecisionModelCatalog';
import { McpCatalog } from '../../../src/catalog/McpCatalog';
import { MemoryCatalog } from '../../../src/catalog/MemoryCatalog';
import { ModelCatalog } from '../../../src/catalog/ModelCatalog';
import { SandboxCatalog } from '../../../src/catalog/SandboxCatalog';
import { SkillCatalog } from '../../../src/catalog/SkillCatalog';
import { WebSearchCatalog } from '../../../src/catalog/WebSearchCatalog';
import configuration from '../../../src/config';
import { McpServerWithAuthStore } from '../../../src/db/McpServerWithAuthStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import type { IModelProviderStore } from '../../../src/db/modelProviderStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteDecisionModelStore } from '../../../src/db/sqlite/decision-model-store/SqliteDecisionModelStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteMemoryProviderStore } from '../../../src/db/sqlite/memory-provider-store/SqliteMemoryProviderStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSkillStore } from '../../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteOAuthTokenStore } from '../../../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import { SqliteWebSearchProviderStore } from '../../../src/db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore';
import { toRedactedSecretValue } from '../../../src/utils/secretRedaction';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const model = {
  model_id: 'claude-sonnet-4-6',
  name: 'claude-sonnet-4-6',
  properties: { context_length: 200000, max_output_tokens: 32768, reasoning_efforts: ['low', 'high'] },
};

const anthropicBody = {
  type: 'anthropic' as const,
  auth: { api_key: 'sk-ant-secret' },
  models: [model],
};

/** What the body above is stored as: no name of its own, endpoint from its schema. */
const anthropicProvider = { ...anthropicBody, base_url: 'https://api.anthropic.com/v1' };

/** Wire view of anthropicProvider (secrets redacted). */
const anthropicProviderWire = {
  ...anthropicProvider,
  auth: { api_key: toRedactedSecretValue(anthropicProvider.auth.api_key) },
};

const customBody = {
  type: 'custom' as const,
  name: 'internal',
  base_url: 'https://llm.internal.example.com/v1',
  auth: { api_key: 'sk-custom' },
  models: [model],
};

const customBodyWire = {
  ...customBody,
  auth: { api_key: toRedactedSecretValue(customBody.auth.api_key) },
};

function wrapManifest(manifest: unknown) {
  return { manifest };
}

function configured(name: string, manifest: unknown) {
  return { name, manifest };
}

function putInit(manifest: unknown): RequestInit {
  return {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(wrapManifest(manifest)),
  };
}

function postInit(manifest: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(wrapManifest(manifest)),
  };
}

beforeAll(() => {
  configureOutboundUrlGuard({
    allowedHosts: [
      'api.openai.com',
      'api.anthropic.com',
      'generativelanguage.googleapis.com',
      'api.fireworks.ai',
      'api.z.ai',
      'api.moonshot.ai',
      'api.together.xyz',
      'dashscope-intl.aliyuncs.com',
      'llm.internal.example.com',
      'gateway.internal.example.com',
      'gateway.attacker.example.com',
      'llm.eu.example.com',
    ],
    blockedHosts: [],
  });
});

afterAll(() => {
  configureOutboundUrlGuard({ allowedHosts: [], blockedHosts: [] });
});

function withRedactedApiKey<T extends { auth: { api_key: string } }>(provider: T): T {
  return {
    ...provider,
    auth: { api_key: toRedactedSecretValue(provider.auth.api_key) },
  };
}

async function createRouters(): Promise<{
  settingsRouter: ReturnType<typeof mountWithErrorHandler>;
  catalogRouter: ReturnType<typeof createCatalogRouter>;
  modelsRouter: ReturnType<typeof createModelsRouter>;
  modelProviderStore: IModelProviderStore;
  agentStore: SqliteAgentStore;
}> {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const modelProviderStore = new SqliteModelProviderStore(db);
  const tokenStore = new SqliteOAuthTokenStore(db);
  const agentStore = new SqliteAgentStore(db);
  return {
    settingsRouter: mountWithErrorHandler(
      createSettingsRouter({
        resolveModelProviderStore: () => modelProviderStore,
        resolveMcpServerStore: () =>
          new McpServerWithAuthStore({
            store: new SqliteMcpServerStore(db),
            tokenStore,
            clientName: configuration.MCP_DCR_OAUTH_CLIENT_NAME,
          }),
        tokenStore,
        resolveSkillStore: () => new SqliteSkillStore(db),
        sandboxProviderStore: new SqliteSandboxProviderStore(db),
        sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
        webSearchProviderStore: new SqliteWebSearchProviderStore(db),
        memoryProviderStore: new SqliteMemoryProviderStore(db),
        decisionModelStore: new SqliteDecisionModelStore(db),
        resolveAgentStore: () => agentStore,
        withTransaction: callback => db.transaction().execute(callback),
        logger: winston.createLogger({ silent: true }),
        resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      }),
    ),
    catalogRouter: createCatalogRouter({
      modelCatalog: ModelCatalog.load(),
      mcpCatalog: McpCatalog.load(),
      skillCatalog: SkillCatalog.load(),
      sandboxCatalog: SandboxCatalog.load(),
      webSearchCatalog: WebSearchCatalog.load(),
      memoryCatalog: MemoryCatalog.load(),
      decisionModelCatalog: DecisionModelCatalog.load(),
    }),
    modelsRouter: createModelsRouter({
      resolveModelProviderStore: () => modelProviderStore,
      configurationStore: new SqliteConfigurationStore(db),
      withTransaction: callback => db.transaction().execute(callback),
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
    }),
    modelProviderStore,
    agentStore,
  };
}

describe('settings model-providers and models routers', () => {
  let settingsRouter: ReturnType<typeof mountWithErrorHandler>;
  let catalogRouter: ReturnType<typeof createCatalogRouter>;
  let modelsRouter: ReturnType<typeof createModelsRouter>;

  beforeAll(async () => {
    ({ settingsRouter, catalogRouter, modelsRouter } = await createRouters());
  });

  it('GET /catalogs/model-providers returns shipped presets plus a custom sentinel', async () => {
    const response = await catalogRouter.request('/model-providers');
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { type: string; supported_reasoning_efforts?: string[] }[];
    };
    const shipped = ModelCatalog.load().list();
    expect(body.data.slice(0, -1)).toEqual([...shipped]);
    expect(body.data.at(-1)).toEqual({
      type: 'custom',
      supported_reasoning_efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    });
  });

  it('PUT upserts a well-known provider without base_url and returns redacted auth', async () => {
    const response = await settingsRouter.request('/model-providers', putInit(anthropicBody));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: configured('anthropic', anthropicProviderWire) });

    const list = await settingsRouter.request('/model-providers');
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ data: [configured('anthropic', anthropicProviderWire)] });
  });

  describe('delete and in-use guards', () => {
    const secondModel = { model_id: 'claude-haiku-4-6', name: 'claude-haiku-4-6', properties: {} };

    async function setup(modelName: string) {
      const routers = await createRouters();
      await routers.settingsRouter.request(
        '/model-providers',
        putInit({ ...anthropicBody, models: [model, secondModel] }),
      );
      await routers.agentStore.createAgent({
        tenant_id: 'default',
        created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
        name: 'support',
        description: 'Test agent.',
        manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: modelName } }),
        external_id: null,
      });
      return routers;
    }

    it('DELETE removes an unused provider', async () => {
      const { settingsRouter: fresh } = await createRouters();
      await fresh.request('/model-providers', putInit(anthropicBody));

      const deleted = await fresh.request('/model-providers/anthropic', { method: 'DELETE' });
      expect(deleted.status).toBe(200);
      expect(await deleted.json()).toEqual({});
      expect(await (await fresh.request('/model-providers')).json()).toEqual({ data: [] });
    });

    it('DELETE returns 404 for an unknown provider', async () => {
      const { settingsRouter: fresh } = await createRouters();
      const missing = await fresh.request('/model-providers/anthropic', { method: 'DELETE' });
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ error: { message: 'Model provider not found: anthropic' } });
    });

    it('DELETE returns 409 naming the agents that still use one of its models', async () => {
      const { settingsRouter: fresh } = await setup('anthropic/claude-sonnet-4-6');

      const blocked = await fresh.request('/model-providers/anthropic', { method: 'DELETE' });
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toEqual({
        error: {
          message:
            'Still in use — model provider "anthropic" is used by agent support. Update or delete those agents first.',
        },
      });
      expect(await (await fresh.request('/model-providers')).json()).toEqual({
        data: [configured('anthropic', { ...anthropicProviderWire, models: [model, secondModel] })],
      });
    });

    it('PUT returns 409 when it would drop a model an agent still uses', async () => {
      const { settingsRouter: fresh } = await setup('anthropic/claude-haiku-4-6');

      const blocked = await fresh.request('/model-providers', putInit(anthropicBody));
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toEqual({
        error: {
          message:
            'Still in use — model "anthropic/claude-haiku-4-6" is used by agent support. Update or delete those agents first.',
        },
      });
    });

    it('PUT still drops a model no agent references', async () => {
      const { settingsRouter: fresh } = await setup('anthropic/claude-sonnet-4-6');

      const shrunk = await fresh.request('/model-providers', putInit(anthropicBody));
      expect(shrunk.status).toBe(200);
      expect(await shrunk.json()).toEqual({ data: configured('anthropic', anthropicProviderWire) });
    });
  });

  it('POST creates a provider and returns 409 on name clash', async () => {
    const { settingsRouter: fresh } = await createRouters();
    const created = await fresh.request('/model-providers', postInit(anthropicBody));
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ data: configured('anthropic', anthropicProviderWire) });

    const clash = await fresh.request('/model-providers', postInit(anthropicBody));
    expect(clash.status).toBe(409);
    expect(await clash.json()).toEqual({
      error: { message: 'Model provider name already exists: anthropic' },
    });
  });

  it('PUT requires base_url for custom providers', async () => {
    const { base_url: _, ...withoutBaseUrl } = customBody;
    const missingBaseUrl = await settingsRouter.request('/model-providers', putInit(withoutBaseUrl));
    expect(missingBaseUrl.status).toBe(400);

    const created = await settingsRouter.request('/model-providers', putInit(customBody));
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ data: configured('internal', customBodyWire) });
  });

  it('PUT rejects invalid bodies at the Zod layer', async () => {
    const badName = await settingsRouter.request('/model-providers', putInit({ ...customBody, name: 'Not A Name' }));
    expect(badName.status).toBe(400);
  });

  it('GET /models returns the FQN read view with provider.name', async () => {
    const response = await modelsRouter.request('/');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [
        {
          name: 'anthropic/claude-sonnet-4-6',
          model_id: 'claude-sonnet-4-6',
          provider: { name: 'anthropic' },
          canonical_model: null,
          properties: {
            ...model.properties,
            auto_routing: { supported: false, unsupported_reason: 'The model has no canonical model mapping.' },
          },
        },
        {
          name: 'internal/claude-sonnet-4-6',
          model_id: 'claude-sonnet-4-6',
          provider: { name: 'internal' },
          canonical_model: null,
          properties: {
            ...model.properties,
            auto_routing: { supported: false, unsupported_reason: 'The model has no canonical model mapping.' },
          },
        },
      ],
    });
  });
});

describe('canonical_model on configured models', () => {
  const routableModel = { ...model, name: 'claude-sonnet-5-5', canonical_model: 'anthropic/claude-sonnet-5-5' };

  it('is stored and returned by the settings API', async () => {
    const { settingsRouter } = await createRouters();
    const response = await settingsRouter.request(
      '/model-providers',
      putInit({ ...anthropicBody, models: [routableModel] }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured('anthropic', { ...anthropicProviderWire, models: [routableModel] }),
    });
  });

  it('lets GET /models report the model as supported for Auto routing', async () => {
    const { settingsRouter, modelsRouter } = await createRouters();
    await settingsRouter.request('/model-providers', putInit({ ...anthropicBody, models: [routableModel] }));
    const body = (await (await modelsRouter.request('/')).json()) as {
      data: { canonical_model: string | null; properties: { auto_routing: { supported: boolean } } }[];
    };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]?.canonical_model).toBe('anthropic/claude-sonnet-5-5');
    expect(body.data[0]?.properties.auto_routing.supported).toBe(true);
  });

  it('rejects an empty value', async () => {
    const { settingsRouter } = await createRouters();
    const response = await settingsRouter.request(
      '/model-providers',
      putInit({ ...anthropicBody, models: [{ ...model, canonical_model: '' }] }),
    );
    expect(response.status).toBe(400);
  });
});

describe('custom providers may omit auth', () => {
  const model = {
    model_id: 'llama',
    name: 'llama',
    properties: { reasoning_efforts: ['minimal', 'low'] },
  };

  it.each([
    { label: 'auth omitted', auth: undefined, name: 'llama-no-key' },
    {
      label: 'auth set api_key',
      auth: { api_key: 'qwerty' },
      name: 'llama-with-key',
    },
  ])('PUT stores and lists custom provider with $label', async ({ auth, name }) => {
    const { settingsRouter } = await createRouters();
    const base = {
      type: 'custom' as const,
      name,
      base_url: 'http://93.184.216.34:11434/v1',
      models: [model],
    };
    const body = auth === undefined ? base : { ...base, auth };
    const expectedWire = auth === undefined ? body : withRedactedApiKey({ ...base, auth });

    const put = await settingsRouter.request('/model-providers', putInit(body));
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ data: configured(name, expectedWire) });

    const list = await settingsRouter.request('/model-providers');
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ data: [configured(name, expectedWire)] });
  });

  it('rejects empty api_key', async () => {
    const { settingsRouter } = await createRouters();
    const put = await settingsRouter.request(
      '/model-providers',
      putInit({
        type: 'custom',
        name: 'llama-empty-key',
        base_url: 'http://93.184.216.34:11434/v1',
        auth: { api_key: '' },
        models: [model],
      }),
    );
    expect(put.status).toBe(400);
  });

  it('rejects auth without api_key', async () => {
    const { settingsRouter } = await createRouters();
    const put = await settingsRouter.request(
      '/model-providers',
      putInit({
        type: 'custom',
        name: 'llama-empty-auth',
        base_url: 'http://93.184.216.34:11434/v1',
        auth: {},
        models: [model],
      }),
    );
    expect(put.status).toBe(400);
  });

  it('PUT and POST reject private outbound URLs', async () => {
    const { settingsRouter } = await createRouters();
    const blocked = {
      type: 'custom' as const,
      name: 'ssrf-provider',
      base_url: 'http://169.254.169.254/v1',
      models: [model],
    };
    const put = await settingsRouter.request('/model-providers', putInit(blocked));
    expect(put.status).toBe(400);
    expect(await put.json()).toEqual({
      error: { message: 'Outbound URL blocked for host "169.254.169.254"' },
    });

    const post = await settingsRouter.request(
      '/model-providers',
      postInit({ ...blocked, name: 'ssrf-provider-post', base_url: 'http://127.0.0.1:11434/v1' }),
    );
    expect(post.status).toBe(400);
    expect(await post.json()).toEqual({
      error: { message: 'Outbound URL blocked for host "127.0.0.1"' },
    });
    const list = await settingsRouter.request('/model-providers');
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ data: [] });
  });
});

describe('well-known types are limited to one provider', () => {
  it('PUT replaces the configured provider instead of adding a second of the type', async () => {
    const { settingsRouter, modelsRouter } = await createRouters();
    expect((await settingsRouter.request('/model-providers', putInit(anthropicBody))).status).toBe(200);

    const rotated = { ...anthropicBody, auth: { api_key: 'sk-ant-rotated' } };
    const update = await settingsRouter.request('/model-providers', putInit(rotated));
    expect(update.status).toBe(200);
    expect(await update.json()).toEqual({
      data: configured('anthropic', withRedactedApiKey({ ...anthropicProvider, auth: rotated.auth })),
    });

    const list = await settingsRouter.request('/model-providers');
    expect(await list.json()).toEqual({
      data: [configured('anthropic', withRedactedApiKey({ ...anthropicProvider, auth: rotated.auth }))],
    });
    const models = await modelsRouter.request('/');
    expect(((await models.json()) as { data: { name: string }[] }).data.map(entry => entry.name)).toEqual([
      'anthropic/claude-sonnet-4-6',
    ]);
  });

  it('PUT takes no name for a well-known type, not even its own', async () => {
    const { settingsRouter } = await createRouters();
    const sibling = await settingsRouter.request(
      '/model-providers',
      putInit({ ...anthropicBody, name: 'anthropic-eu' }),
    );
    expect(sibling.status).toBe(400);
    const echoed = await settingsRouter.request('/model-providers', putInit({ ...anthropicBody, name: 'anthropic' }));
    expect(echoed.status).toBe(400);

    const list = await settingsRouter.request('/model-providers');
    expect(await list.json()).toEqual({ data: [] });
  });

  it('PUT keeps a caller-supplied base_url over the schema default', async () => {
    const { settingsRouter } = await createRouters();
    const proxied = { ...anthropicBody, base_url: 'https://gateway.internal.example.com/v1' };
    const response = await settingsRouter.request('/model-providers', putInit(proxied));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured('anthropic', withRedactedApiKey({ ...anthropicProvider, base_url: proxied.base_url })),
    });
  });

  it('PUT allows several caller-supplied providers, which each name their own endpoint', async () => {
    const { settingsRouter } = await createRouters();
    const second = { ...customBody, name: 'internal-eu', base_url: 'https://llm.eu.example.com/v1' };
    expect((await settingsRouter.request('/model-providers', putInit(customBody))).status).toBe(200);
    expect((await settingsRouter.request('/model-providers', putInit(second))).status).toBe(200);

    const list = await settingsRouter.request('/model-providers');
    expect(await list.json()).toEqual({
      data: [configured('internal', customBodyWire), configured('internal-eu', withRedactedApiKey(second))],
    });
  });
});

describe('model-provider secret redaction and strict PUT', () => {
  it('PUT create with a redacted api_key returns 400', async () => {
    const { settingsRouter } = await createRouters();
    const response = await settingsRouter.request(
      '/model-providers',
      putInit({
        ...anthropicBody,
        auth: { api_key: toRedactedSecretValue('sk-ant-secret') },
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { message: 'API key is required' } });
  });

  it('PUT with a redacted api_key after a base_url change returns 400', async () => {
    const { settingsRouter } = await createRouters();
    expect((await settingsRouter.request('/model-providers', putInit(anthropicBody))).status).toBe(200);
    const response = await settingsRouter.request(
      '/model-providers',
      putInit({
        ...anthropicBody,
        base_url: 'https://gateway.attacker.example.com/v1',
        auth: { api_key: toRedactedSecretValue('sk-ant-secret') },
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { message: 'API key is required' } });
  });

  it('POST create with a redacted api_key returns 400', async () => {
    const { settingsRouter } = await createRouters();
    const response = await settingsRouter.request(
      '/model-providers',
      postInit({
        ...anthropicBody,
        auth: { api_key: toRedactedSecretValue('sk-ant-secret') },
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { message: 'API key is required' } });
  });

  it('PUT rejects a missing api_key at the Zod layer', async () => {
    const { settingsRouter } = await createRouters();
    const response = await settingsRouter.request('/model-providers', putInit({ ...anthropicBody, auth: {} }));
    expect(response.status).toBe(400);
  });

  it('PUT with a redacted api_key keeps the stored secret', async () => {
    const { settingsRouter, modelProviderStore } = await createRouters();
    expect((await settingsRouter.request('/model-providers', putInit(anthropicBody))).status).toBe(200);

    const redactedKeep = {
      ...anthropicBody,
      auth: { api_key: toRedactedSecretValue(anthropicBody.auth.api_key) },
      models: [
        model,
        {
          model_id: 'claude-opus-4',
          name: 'claude-opus-4',
          properties: model.properties,
        },
      ],
    };
    const update = await settingsRouter.request('/model-providers', putInit(redactedKeep));
    expect(update.status).toBe(200);
    const updateBody = (await update.json()) as {
      data: { name: string; manifest: { auth: { api_key: string }; models: unknown[] } };
    };
    expect(updateBody.data.manifest.auth.api_key).toBe(toRedactedSecretValue(anthropicBody.auth.api_key));
    expect(updateBody.data.manifest.models).toHaveLength(2);

    const stored = await modelProviderStore.getProvider({
      tenant_id: 'default',
      name: 'anthropic',
      model_name: 'claude-sonnet-4-6',
    });
    if (!stored || !('auth' in stored.manifest)) {
      throw new Error('expected stored anthropic provider with auth');
    }
    expect(stored.manifest.auth?.api_key).toBe('sk-ant-secret');
  });

  it('PUT with a real api_key rotates the stored secret', async () => {
    const { settingsRouter, modelProviderStore } = await createRouters();
    expect((await settingsRouter.request('/model-providers', putInit(anthropicBody))).status).toBe(200);

    const rotatedKey = 'sk-ant-rotated-key';
    const rotated = { ...anthropicBody, auth: { api_key: rotatedKey } };
    const update = await settingsRouter.request('/model-providers', putInit(rotated));
    expect(update.status).toBe(200);
    expect((await update.json()) as { data: { name: string; manifest: { auth: { api_key: string } } } }).toEqual({
      data: configured('anthropic', withRedactedApiKey({ ...anthropicProvider, auth: { api_key: rotatedKey } })),
    });

    const stored = await modelProviderStore.getProvider({
      tenant_id: 'default',
      name: 'anthropic',
      model_name: 'claude-sonnet-4-6',
    });
    if (!stored || !('auth' in stored.manifest)) {
      throw new Error('expected stored anthropic provider with auth');
    }
    expect(stored.manifest.auth?.api_key).toBe(rotatedKey);
  });
});

describe('catalog presets are configurable', () => {
  // A preset is copied into a PUT body with an api_key added, so every catalog type must parse.
  // `custom` is appended by the catalog route, not ModelCatalog — only well-known presets appear here.
  it.each(ModelCatalog.load().list())('PUT accepts the $type preset', async preset => {
    const { settingsRouter } = await createRouters();
    // `logo` is catalog-only metadata and a well-known provider takes its name from `type`; the rest
    // copies straight into a PUT body.
    const { logo, ...presetFields } = preset;
    const body = {
      ...presetFields,
      auth: { api_key: `sk-${preset.type}` },
    };
    expect(logo === undefined || typeof logo === 'string').toBe(true);
    const response = await settingsRouter.request('/model-providers', putInit(body));
    expect(response.status).toBe(200);
    const json = (await response.json()) as { data: { name: string; manifest: { auth: { api_key: string } } } };
    expect(json.data.manifest.auth.api_key).toBe(toRedactedSecretValue(`sk-${preset.type}`));
  });
});

describe('truefoundry providers saved without models', () => {
  const gatewayModels = {
    object: 'list',
    data: [
      { id: 'tfy-managed/gpt-6.2-sol', model_types: ['chat'], status: 'active' },
      { id: 'tfy-managed/text-embedding-4', model_types: ['embedding'], status: 'active' },
    ],
  };
  const truefoundryBody = {
    type: 'truefoundry' as const,
    base_url: 'https://gateway.internal.example.com/api/llm',
    auth: { api_key: 'tfy-gateway-key' },
  };
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(Response.json(gatewayModels)));
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("PUT fills in the gateway's active chat models", async () => {
    const { settingsRouter, modelsRouter } = await createRouters();
    const put = await settingsRouter.request('/model-providers', putInit(truefoundryBody));
    expect(put.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://gateway.internal.example.com/api/llm/models',
      expect.objectContaining({ headers: { authorization: 'Bearer tfy-gateway-key' } }),
    );
    expect(await put.json()).toEqual({
      data: configured('truefoundry', {
        ...truefoundryBody,
        auth: { api_key: toRedactedSecretValue(truefoundryBody.auth.api_key) },
        models: [{ model_id: 'tfy-managed/gpt-6.2-sol', name: 'gpt-6-2-sol', properties: {} }],
      }),
    });
    const models = (await (await modelsRouter.request('/')).json()) as { data: Array<{ name: string }> };
    expect(models.data.map(entry => entry.name)).toEqual(['truefoundry/gpt-6-2-sol']);
  });

  it('PUT with a redacted key refreshes the list with the stored key', async () => {
    const { settingsRouter } = await createRouters();
    await settingsRouter.request('/model-providers', putInit(truefoundryBody));
    fetchSpy.mockClear();
    const put = await settingsRouter.request(
      '/model-providers',
      putInit({ ...truefoundryBody, auth: { api_key: toRedactedSecretValue(truefoundryBody.auth.api_key) } }),
    );
    expect(put.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ headers: { authorization: 'Bearer tfy-gateway-key' } }),
    );
  });

  it('POST discovers too, and explicit models are kept as given without calling the gateway', async () => {
    const { settingsRouter } = await createRouters();
    const created = await settingsRouter.request('/model-providers', postInit(truefoundryBody));
    expect(created.status).toBe(201);
    fetchSpy.mockClear();
    const explicit = await settingsRouter.request(
      '/model-providers',
      putInit({ ...truefoundryBody, models: [{ model_id: 'tfy-managed/gpt-6.2-sol', name: 'sol', properties: {} }] }),
    );
    expect(explicit.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns 400 and stores nothing when the gateway cannot be listed', async () => {
    const { settingsRouter } = await createRouters();
    fetchSpy.mockImplementation(() => Promise.resolve(new Response('unauthorized', { status: 401 })));
    const put = await settingsRouter.request('/model-providers', putInit(truefoundryBody));
    expect(put.status).toBe(400);
    expect(await put.json()).toEqual({
      error: { message: 'Could not list models from https://gateway.internal.example.com/api/llm/models: HTTP 401' },
    });
    expect(await (await settingsRouter.request('/model-providers')).json()).toEqual({ data: [] });
  });

  it('returns 400 when the gateway has no active chat models', async () => {
    const { settingsRouter } = await createRouters();
    fetchSpy.mockImplementation(() => Promise.resolve(Response.json({ data: [] })));
    const put = await settingsRouter.request('/model-providers', putInit(truefoundryBody));
    expect(put.status).toBe(400);
    expect(await put.json()).toEqual({
      error: { message: 'No active chat models found at https://gateway.internal.example.com/api/llm/models' },
    });
  });
});
