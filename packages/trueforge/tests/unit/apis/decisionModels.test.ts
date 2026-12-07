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
import { toRedactedSecretValue } from '../../../src/utils/secretRedaction';

describe('decision model catalog', () => {
  const catalogRouter = createCatalogRouter({
    modelCatalog: ModelCatalog.load(),
    mcpCatalog: McpCatalog.load(),
    skillCatalog: SkillCatalog.load(),
    sandboxCatalog: SandboxCatalog.load(),
    webSearchCatalog: WebSearchCatalog.load(),
    memoryCatalog: MemoryCatalog.load(),
    decisionModelCatalog: DecisionModelCatalog.load(),
  });

  it('ships at least one preset without credentials', () => {
    const presets = DecisionModelCatalog.load().list();
    expect(presets.length).toBeGreaterThan(0);
    for (const preset of presets) {
      expect(preset).not.toHaveProperty('auth');
    }
  });

  it('GET /catalogs/decision-models returns the shipped catalog verbatim', async () => {
    const response = await catalogRouter.request('/decision-models');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [...DecisionModelCatalog.load().list()] });
  });
});

function putInit(body: unknown): RequestInit {
  return {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

async function createRouter() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const store = new SqliteDecisionModelStore(db);
  const router = createDecisionModelsRouter({
    decisionModelStore: store,
    resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
  });
  return { router, store };
}

const manifest = {
  model_id: 'decision-model-1',
  base_url: 'https://decisions.example.com/v1',
};

describe('settings decision-models router', () => {
  it('GET returns 404 when none configured', async () => {
    const { router } = await createRouter();
    const response = await router.request('/');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { message: 'No decision model configured' } });
  });

  it('PUT without auth is rejected', async () => {
    const { router } = await createRouter();
    const response = await router.request('/', putInit(manifest));
    expect(response.status).toBe(400);
  });

  it('PUT rejects an invalid base_url', async () => {
    const { router } = await createRouter();
    const response = await router.request(
      '/',
      putInit({ ...manifest, base_url: 'not-a-url', auth: { api_key: 'secret-key' } }),
    );
    expect(response.status).toBe(400);
  });

  it('PUT upserts the singleton, redacts the key, and a second PUT replaces the same row', async () => {
    const { router, store } = await createRouter();
    const apiKey = 'decision-secret-key';
    const created = await router.request('/', putInit({ ...manifest, auth: { api_key: apiKey } }));
    expect(created.status).toBe(200);
    const redacted = { data: { ...manifest, auth: { api_key: toRedactedSecretValue(apiKey) } } };
    expect(await created.json()).toEqual(redacted);

    const get = await router.request('/');
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual(redacted);

    const first = await store.getDecisionModel('default');
    expect(first?.manifest.auth.api_key).toBe(apiKey);

    const rotated = await router.request(
      '/',
      putInit({ ...manifest, model_id: 'decision-model-2', auth: { api_key: 'decision-rotated-key' } }),
    );
    expect(rotated.status).toBe(200);

    const second = await store.getDecisionModel('default');
    expect(second?.manifest).toEqual({
      ...manifest,
      model_id: 'decision-model-2',
      auth: { api_key: 'decision-rotated-key' },
    });
    expect(second?.created_at).toBe(first?.created_at);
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
    const stored = await store.getDecisionModel('default');
    expect(stored?.manifest.auth.api_key).toBe(apiKey);
    expect(stored?.manifest.model_id).toBe('decision-model-3');
  });

  it('PUT with a redacted api_key and nothing stored is rejected', async () => {
    const { router } = await createRouter();
    const response = await router.request(
      '/',
      putInit({ ...manifest, auth: { api_key: toRedactedSecretValue('never-stored') } }),
    );
    expect(response.status).toBe(400);
  });
});
