import { configureOutboundUrlGuard } from '@truefoundry/trueforge-core/core';
import { createCatalogRouter } from '../../../src/apis/catalog';
import { createDecisionModelsRouter } from '../../../src/apis/decisionModels';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { DecisionModelCatalog } from '../../../src/catalog/DecisionModelCatalog';
import { McpCatalog } from '../../../src/catalog/McpCatalog';
import { MemoryCatalog } from '../../../src/catalog/MemoryCatalog';
import { ModelCatalog } from '../../../src/catalog/ModelCatalog';
import { SandboxCatalog } from '../../../src/catalog/SandboxCatalog';
import { SkillCatalog } from '../../../src/catalog/SkillCatalog';
import { WebSearchCatalog } from '../../../src/catalog/WebSearchCatalog';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteDecisionModelStore } from '../../../src/db/sqlite/decision-model-store/SqliteDecisionModelStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { DecisionModelManifestSchema, DecisionModelTypeSchema } from '../../../src/schemas/decisionModel';
import { toRedactedSecretValue } from '../../../src/utils/secretRedaction';

describe('decision model catalog', () => {
  const modelProviderStore = new SqliteModelProviderStore(createSqliteDb(':memory:'));
  const catalogRouter = createCatalogRouter({
    modelCatalog: ModelCatalog.load(),
    mcpCatalog: McpCatalog.load(),
    skillCatalog: SkillCatalog.load(),
    sandboxCatalog: SandboxCatalog.load(),
    webSearchCatalog: WebSearchCatalog.load(),
    memoryCatalog: MemoryCatalog.load(),
    decisionModelCatalog: DecisionModelCatalog.load(),
    resolveModelProviderStore: () => modelProviderStore,
    resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
  });

  it('ships well-known providers with preset models and no credentials or endpoint', () => {
    const providers = DecisionModelCatalog.load().list();
    expect(providers.length).toBeGreaterThan(0);
    for (const provider of providers) {
      expect(provider.type).not.toBe('custom');
      expect(provider.models.length).toBeGreaterThan(0);
      expect(provider).not.toHaveProperty('auth');
      expect(provider).not.toHaveProperty('base_url');
      for (const model of provider.models) {
        expect(model).not.toHaveProperty('type');
      }
    }
  });

  it('GET /catalogs/decision-models returns the shipped providers, then the custom sentinel', async () => {
    const response = await catalogRouter.request('/decision-models');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [...DecisionModelCatalog.load().list(), { type: 'custom' }] });
  });

  it('has a manifest schema for every decision model type', () => {
    const manifestTypes = DecisionModelManifestSchema.options.map(option => option.shape.type.value);
    expect([...manifestTypes].sort()).toEqual([...DecisionModelTypeSchema.options].sort());
  });
});

function putInit(body: unknown): RequestInit {
  return jsonInit({ method: 'PUT', body });
}

function patchInit(body: unknown): RequestInit {
  return { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function postInit(body: unknown): RequestInit {
  return jsonInit({ method: 'POST', body });
}

function jsonInit({ method, body }: { method: string; body: unknown }): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ manifest: body }),
  };
}

async function createRouter() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const store = new SqliteDecisionModelStore(db);
  const router = createDecisionModelsRouter({
    decisionModelStore: store,
    withTransaction: callback => db.transaction().execute(callback),
    resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
  });
  return { router, store };
}

const manifest = {
  name: 'default',
  type: 'custom',
  model_id: 'decision-model-1',
  base_url: 'https://decisions.example.com/v1',
};

const key = (name: string) => ({ tenant_id: 'default', name });

describe('settings decision-models router', () => {
  beforeAll(() => {
    configureOutboundUrlGuard({
      allowedHosts: ['decisions.example.com', 'api.openai.com', 'proxy.example.com'],
      blockedHosts: [],
    });
  });

  afterAll(() => {
    configureOutboundUrlGuard({ allowedHosts: [], blockedHosts: [] });
  });

  it('GET lists nothing when none configured', async () => {
    const { router } = await createRouter();
    const response = await router.request('/');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [] });
  });

  it('PUT without auth is rejected', async () => {
    const { router } = await createRouter();
    const response = await router.request('/', putInit(manifest));
    expect(response.status).toBe(400);
  });

  it('PUT requires a valid name', async () => {
    const { router } = await createRouter();
    const { name: _name, ...unnamed } = manifest;
    const missing = await router.request('/', putInit({ ...unnamed, auth: { api_key: 'secret-key' } }));
    expect(missing.status).toBe(400);
    const invalid = await router.request('/', putInit({ ...manifest, name: 'Not Valid', auth: { api_key: 'k' } }));
    expect(invalid.status).toBe(400);
  });

  it('PUT of an openai model without base_url stores the OpenAI default', async () => {
    const { router, store } = await createRouter();
    const response = await router.request(
      '/',
      putInit({ name: 'default', type: 'openai', model_id: 'gpt-6-luna', auth: { api_key: 'openai-key' } }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: {
        name: 'default',
        manifest: { type: 'openai', model_id: 'gpt-6-luna', base_url: 'https://api.openai.com/v1' },
      },
    });
    expect((await store.getDecisionModel(key('default')))?.manifest.base_url).toBe('https://api.openai.com/v1');
  });

  it('PUT of an openai model keeps an overridden base_url', async () => {
    const { router } = await createRouter();
    const response = await router.request(
      '/',
      putInit({
        name: 'default',
        type: 'openai',
        model_id: 'gpt-6-luna',
        base_url: 'https://proxy.example.com/v1',
        auth: { api_key: 'openai-key' },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { manifest: { base_url: 'https://proxy.example.com/v1' } },
    });
  });

  it('PUT of a custom model requires a base_url', async () => {
    const { router } = await createRouter();
    const response = await router.request(
      '/',
      putInit({ name: 'default', type: 'custom', model_id: 'decision-model-1', auth: { api_key: 'secret-key' } }),
    );
    expect(response.status).toBe(400);
  });

  it('PUT rejects a missing or unknown type', async () => {
    const { router } = await createRouter();
    const { type: _type, ...untyped } = manifest;
    const missing = await router.request('/', putInit({ ...untyped, auth: { api_key: 'secret-key' } }));
    expect(missing.status).toBe(400);
    const unknown = await router.request('/', putInit({ ...manifest, type: 'anthropic', auth: { api_key: 'k' } }));
    expect(unknown.status).toBe(400);
  });

  it('PUT rejects a private outbound base_url and stores nothing', async () => {
    const { router, store } = await createRouter();
    const response = await router.request(
      '/',
      putInit({ ...manifest, base_url: 'http://169.254.169.254/v1', auth: { api_key: 'secret-key' } }),
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('Outbound URL blocked for host "169.254.169.254"');
    expect(await store.listDecisionModels({ tenant_id: 'default' })).toEqual([]);
  });

  it('PUT rejects an invalid base_url', async () => {
    const { router } = await createRouter();
    const response = await router.request(
      '/',
      putInit({ ...manifest, base_url: 'not-a-url', auth: { api_key: 'secret-key' } }),
    );
    expect(response.status).toBe(400);
  });

  it('PUT upserts by name, redacts the key, and a second PUT replaces the same row', async () => {
    const { router, store } = await createRouter();
    const apiKey = 'decision-secret-key';
    const created = await router.request('/', putInit({ ...manifest, auth: { api_key: apiKey } }));
    expect(created.status).toBe(200);
    const redacted = {
      name: 'default',
      is_default: true,
      manifest: { ...manifest, auth: { api_key: toRedactedSecretValue(apiKey) } },
    };
    expect(await created.json()).toEqual({ data: redacted });

    const list = await router.request('/');
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ data: [redacted] });

    const first = await store.getDecisionModel(key('default'));
    expect(first?.manifest.auth.api_key).toBe(apiKey);

    const rotated = await router.request(
      '/',
      putInit({ ...manifest, model_id: 'decision-model-2', auth: { api_key: 'decision-rotated-key' } }),
    );
    expect(rotated.status).toBe(200);

    const second = await store.getDecisionModel(key('default'));
    expect(second?.manifest).toEqual({
      ...manifest,
      model_id: 'decision-model-2',
      auth: { api_key: 'decision-rotated-key' },
    });
    expect(second?.created_at).toBe(first?.created_at);
    expect(await store.listDecisionModels({ tenant_id: 'default' })).toHaveLength(1);
  });

  it('stores several decision models side by side, listed by name', async () => {
    const { router } = await createRouter();
    await router.request('/', putInit({ ...manifest, name: 'beta', auth: { api_key: 'key-b' } }));
    await router.request('/', putInit({ ...manifest, name: 'alpha', auth: { api_key: 'key-a' } }));

    const list = await router.request('/');
    expect(await list.json()).toMatchObject({ data: [{ name: 'alpha' }, { name: 'beta' }] });
  });

  it('PUT with a redacted api_key keeps the stored secret', async () => {
    const { router, store } = await createRouter();
    const apiKey = 'decision-keep-secret';
    await router.request('/', putInit({ ...manifest, auth: { api_key: apiKey } }));

    const keep = await router.request(
      '/',
      putInit({ ...manifest, model_id: 'decision-model-3', auth: { api_key: toRedactedSecretValue(apiKey) } }),
    );
    expect(keep.status).toBe(200);
    const stored = await store.getDecisionModel(key('default'));
    expect(stored?.manifest.auth.api_key).toBe(apiKey);
    expect(stored?.manifest.model_id).toBe('decision-model-3');
  });

  it('PUT keeping the stored key is rejected when it points at a different endpoint', async () => {
    const { router, store } = await createRouter();
    const apiKey = 'decision-keep-secret';
    await router.request('/', putInit({ ...manifest, auth: { api_key: apiKey } }));

    const redirected = await router.request(
      '/',
      putInit({
        ...manifest,
        base_url: 'https://proxy.example.com/v1',
        auth: { api_key: toRedactedSecretValue(apiKey) },
      }),
    );
    expect(redirected.status).toBe(400);
    expect(await redirected.text()).toContain('Enter the API key again');
    expect((await store.getDecisionModel(key('default')))?.manifest.base_url).toBe(manifest.base_url);

    // A key typed for the new endpoint is fine, and so is a path-only change that keeps the key.
    const rekeyed = await router.request(
      '/',
      putInit({ ...manifest, base_url: 'https://proxy.example.com/v1', auth: { api_key: 'proxy-key' } }),
    );
    expect(rekeyed.status).toBe(200);
    const samePlace = await router.request(
      '/',
      putInit({
        ...manifest,
        base_url: 'https://proxy.example.com/v2',
        auth: { api_key: toRedactedSecretValue('proxy-key') },
      }),
    );
    expect(samePlace.status).toBe(200);
    expect((await store.getDecisionModel(key('default')))?.manifest.auth.api_key).toBe('proxy-key');
  });

  it('PUT with a redacted api_key and nothing stored under that name is rejected', async () => {
    const { router } = await createRouter();
    await router.request('/', putInit({ ...manifest, name: 'other', auth: { api_key: 'other-key' } }));
    const response = await router.request(
      '/',
      putInit({ ...manifest, auth: { api_key: toRedactedSecretValue('never-stored') } }),
    );
    expect(response.status).toBe(400);
  });

  it('POST creates a decision model and rejects a duplicate name with 409', async () => {
    const { router } = await createRouter();
    const created = await router.request('/', postInit({ ...manifest, auth: { api_key: 'secret-key' } }));
    expect(created.status).toBe(201);
    const duplicate = await router.request('/', postInit({ ...manifest, auth: { api_key: 'another-key' } }));
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: { message: 'Decision model name already exists: default' } });
  });

  it('POST rejects a redacted api_key, since nothing is stored to keep', async () => {
    const { router } = await createRouter();
    const response = await router.request(
      '/',
      postInit({ ...manifest, auth: { api_key: toRedactedSecretValue('never-stored') } }),
    );
    expect(response.status).toBe(400);
  });

  it('the first decision model becomes the default; later ones do not', async () => {
    const { router, store } = await createRouter();
    await router.request('/', putInit({ ...manifest, name: 'first', auth: { api_key: 'key-1' } }));
    await router.request('/', postInit({ ...manifest, name: 'second', auth: { api_key: 'key-2' } }));
    // Replacing never moves the flag.
    await router.request('/', putInit({ ...manifest, name: 'second', auth: { api_key: 'key-3' } }));

    const records = await store.listDecisionModels({ tenant_id: 'default' });
    expect(records.map(record => [record.name, record.is_default])).toEqual([
      ['first', true],
      ['second', false],
    ]);
    expect((await store.getDefaultDecisionModel({ tenant_id: 'default' }))?.name).toBe('first');
  });

  it('PATCH moves the default but cannot clear it', async () => {
    const { router, store } = await createRouter();
    await router.request('/', putInit({ ...manifest, name: 'first', auth: { api_key: 'key-1' } }));
    await router.request('/', putInit({ ...manifest, name: 'second', auth: { api_key: 'key-2' } }));

    const moved = await router.request('/second', patchInit({ is_default: true }));
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ data: { name: 'second', is_default: true } });
    expect((await store.getDecisionModel(key('first')))?.is_default).toBe(false);
    expect((await store.getDefaultDecisionModel({ tenant_id: 'default' }))?.name).toBe('second');

    const cleared = await router.request('/second', patchInit({ is_default: false }));
    expect(cleared.status).toBe(400);
    expect((await store.getDefaultDecisionModel({ tenant_id: 'default' }))?.name).toBe('second');
  });

  it('PATCH 404s for an unknown name and rejects a missing flag', async () => {
    const { router } = await createRouter();
    expect((await router.request('/missing', patchInit({ is_default: true }))).status).toBe(404);
    await router.request('/', putInit({ ...manifest, auth: { api_key: 'key' } }));
    expect((await router.request('/default', patchInit({}))).status).toBe(400);
  });

  it('DELETE removes a non-default decision model, refuses the default, and 404s for an unknown name', async () => {
    const { router, store } = await createRouter();
    await router.request('/', putInit({ ...manifest, auth: { api_key: 'secret-key' } }));
    await router.request('/', putInit({ ...manifest, name: 'other', auth: { api_key: 'other-key' } }));

    const refused = await router.request('/default', { method: 'DELETE' });
    expect(refused.status).toBe(409);
    expect(await store.getDecisionModel(key('default'))).toBeDefined();

    const removed = await router.request('/other', { method: 'DELETE' });
    expect(removed.status).toBe(200);
    expect(await store.getDecisionModel(key('other'))).toBeUndefined();

    const missing = await router.request('/other', { method: 'DELETE' });
    expect(missing.status).toBe(404);
  });

  it('DELETE refuses the default even when it is the only decision model', async () => {
    const { router, store } = await createRouter();
    await router.request('/', putInit({ ...manifest, auth: { api_key: 'secret-key' } }));

    expect((await router.request('/default', { method: 'DELETE' })).status).toBe(409);
    expect(await store.getDecisionModel(key('default'))).toBeDefined();
  });
});
