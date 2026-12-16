import { sql, type Kysely } from 'kysely';
import { createConfigurationRouter } from '../../../src/apis/configuration';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import configuration, { parseTrueFoundryModelRouting } from '../../../src/config';
import type { IConfigurationStore } from '../../../src/db/configurationStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import type { ModelInfo } from '../../../src/db/modelProviderStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import type { Database } from '../../../src/db/sqlite/types';
import type { ResolveModelRouting } from '../../../src/runtime/modelRouting';
import { availableModelRouting, platformModelRouting } from '../modelRoutingHelpers';

function patchInit(manifest: unknown): RequestInit {
  return {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ manifest }),
  };
}

const modelNames = (count: number) => Array.from({ length: count }, (_, index) => `acct/model-${String(index)}`);

// Any four consecutive default models together serve every routing category.
const ROUTABLE_CANONICAL_IDS = [
  'google/gemini-3-8-flash',
  'google/gemini-4-argon',
  'anthropic/claude-fable-5-2',
  'anthropic/claude-haiku-5-5',
];
const defaultCanonicalModels = Object.fromEntries(
  modelNames(10).flatMap((name, index) => {
    const canonicalId = ROUTABLE_CANONICAL_IDS[index % ROUTABLE_CANONICAL_IDS.length];
    return canonicalId === undefined ? [] : [[name, canonicalId]];
  }),
);

/** Sets up model routing for `tenantId` for the tests in the surrounding describe. */
function useModelRouting(tenantId: string) {
  const routingKeys = ['STANDALONE', 'TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL', 'TRUEFOUNDRY_MODEL_ROUTING'] as const;
  let previous: Map<(typeof routingKeys)[number], unknown> | undefined;

  beforeEach(() => {
    previous = new Map(routingKeys.map(key => [key, Reflect.get(configuration, key)]));
    Reflect.set(configuration, 'STANDALONE', false);
    Reflect.set(configuration, 'TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL', 'http://sfy.example');
    Reflect.set(
      configuration,
      'TRUEFOUNDRY_MODEL_ROUTING',
      parseTrueFoundryModelRouting(
        JSON.stringify({
          decision_model: { name: 'typesafe/jev-1.13.0', api_key: 'test-routing-key' },
          tenants: { [tenantId]: { enabled: 'on' } },
        }),
      ),
    );
  });

  afterEach(() => {
    for (const [key, value] of previous ?? []) Reflect.set(configuration, key, value);
    previous = undefined;
  });
}

/** Lists a fixed set of models, standing in for the models the calling admin has access to. */
class ListedModelsStore extends SqliteModelProviderStore {
  readonly #models: ModelInfo[];

  constructor({
    db,
    names,
    canonicalModels = {},
  }: {
    db: Kysely<Database>;
    names: string[];
    /** Canonical ids by model name, which place a model in a routing category. */
    canonicalModels?: Record<string, string>;
  }) {
    super(db);
    this.#models = names.map(name => ({
      name,
      model_id: name,
      provider: { name: 'acct' },
      properties: {},
      canonical_model: canonicalModels[name] ?? null,
      cost: 1,
    }));
  }

  override listModels(): Promise<ModelInfo[]> {
    return Promise.resolve(this.#models);
  }
}

/** The admin can access `accessibleModels`; by default the ten models the tests pick from. */
async function createRouter({
  accessibleModels = modelNames(10),
  canonicalModels = defaultCanonicalModels,
  resolveModelRouting = platformModelRouting,
}: {
  accessibleModels?: string[];
  canonicalModels?: Record<string, string>;
  resolveModelRouting?: ResolveModelRouting;
} = {}) {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const store = new SqliteConfigurationStore(db);
  const router = createConfigurationRouter({
    resolveConfigurationStore: () => store,
    resolveModelProviderStore: () => new ListedModelsStore({ db, names: accessibleModels, canonicalModels }),
    resolveModelRouting,
    resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
  });
  return { router, store, db };
}

describe('settings configuration router', () => {
  it('GET reports the defaults (memory on) and materialises the row on first read', async () => {
    const { router, store } = await createRouter();

    const response = await router.request('/');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: {
        manifest: {
          web_search: { enabled: true },
          memory: { enabled: true },
          models: { names: [], auto_routing: { enabled: false, candidate_models: [] } },
        },
        updated_at: expect.any(String),
      },
    });
    await expect(store.getConfiguration(STANDALONE_REQUEST_CONTEXT.tenant_id)).resolves.toEqual({
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      manifest: {
        web_search: { enabled: true },
        memory: { enabled: true },
        models: { names: [], auto_routing: { enabled: false, candidate_models: [] } },
      },
      updated_at: expect.any(String),
    });
  });

  it('PATCH saves the switches and a later GET reads them back', async () => {
    const { router } = await createRouter();

    const patched = await router.request('/', patchInit({ web_search: { enabled: false } }));
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      data: { manifest: { web_search: { enabled: false }, memory: { enabled: true } } },
    });

    const get = await router.request('/');
    expect(get.status).toBe(200);
    expect(await get.json()).toMatchObject({
      data: { manifest: { web_search: { enabled: false }, memory: { enabled: true } } },
    });
  });

  it('PATCH on a tenant with nothing saved starts from the defaults', async () => {
    const { router, store } = await createRouter();

    const patched = await router.request('/', patchInit({ web_search: { enabled: false } }));
    expect(patched.status).toBe(200);
    await expect(store.getConfiguration(STANDALONE_REQUEST_CONTEXT.tenant_id)).resolves.toMatchObject({
      manifest: { web_search: { enabled: false }, memory: { enabled: true } },
    });
  });

  it('PATCH can turn web search back on', async () => {
    const { router, store } = await createRouter();

    await router.request('/', patchInit({ web_search: { enabled: false } }));
    const reEnabled = await router.request('/', patchInit({ web_search: { enabled: true } }));
    expect(reEnabled.status).toBe(200);

    await expect(store.getConfiguration(STANDALONE_REQUEST_CONTEXT.tenant_id)).resolves.toMatchObject({
      manifest: { web_search: { enabled: true }, memory: { enabled: true } },
    });
  });

  it('PATCH turns memory off without touching web search', async () => {
    const { router, store } = await createRouter();

    const patched = await router.request('/', patchInit({ memory: { enabled: false } }));
    expect(patched.status).toBe(200);

    await expect(store.getConfiguration(STANDALONE_REQUEST_CONTEXT.tenant_id)).resolves.toMatchObject({
      manifest: { web_search: { enabled: true }, memory: { enabled: false } },
    });
  });

  describe('Auto mode without TrueFoundry routing', () => {
    const tenantId = STANDALONE_REQUEST_CONTEXT.tenant_id;
    const four = modelNames(4);

    it('rejects setting the list until a decision model is configured, and saves nothing', async () => {
      const { router, store } = await createRouter({
        resolveModelRouting: () => Promise.resolve({ status: 'unavailable', reason: 'no_decision_model' }),
      });

      const patched = await router.request('/', patchInit({ models: { auto_routing: { candidate_models: four } } }));

      expect(patched.status).toBe(400);
      expect(await patched.json()).toEqual({
        error: { message: 'Configure a decision model before changing auto model routing.' },
      });
      expect(await store.getConfiguration(tenantId)).toBeUndefined();
    });

    it('saves the list once a decision model is configured', async () => {
      const { router, store } = await createRouter({ resolveModelRouting: availableModelRouting });

      const patched = await router.request('/', patchInit({ models: { auto_routing: { candidate_models: four } } }));

      expect(patched.status).toBe(200);
      expect((await store.getConfiguration(tenantId))?.manifest.models.auto_routing.candidate_models).toEqual(four);
    });
  });

  describe('Auto mode model candidate list', () => {
    const tenantId = STANDALONE_REQUEST_CONTEXT.tenant_id;
    const four = modelNames(4);
    useModelRouting(tenantId);

    async function savedList(store: Awaited<ReturnType<typeof createRouter>>['store']) {
      // No row at all (nothing was ever saved) reads as an empty list.
      return (await store.getConfiguration(tenantId))?.manifest.models.auto_routing.candidate_models ?? [];
    }

    it('rejects setting the list when model routing is off for the tenant, and saves nothing', async () => {
      Reflect.set(configuration, 'TRUEFOUNDRY_MODEL_ROUTING', undefined);
      const { router, store } = await createRouter();

      const patched = await router.request('/', patchInit({ models: { auto_routing: { candidate_models: four } } }));

      expect(patched.status).toBe(400);
      expect(await patched.json()).toEqual({ error: { message: 'Model routing is not enabled for this tenant.' } });
      expect(await savedList(store)).toEqual([]);
    });

    it('saves the list without repeats and reads it back', async () => {
      const { router, store } = await createRouter();

      const saved = await router.request(
        '/',
        patchInit({ models: { auto_routing: { candidate_models: [...four, 'acct/model-0'] } } }),
      );
      expect(saved.status).toBe(200);
      expect(await (await router.request('/')).json()).toMatchObject({
        data: { manifest: { models: { auto_routing: { enabled: false, candidate_models: four } } } },
      });
      expect(await savedList(store)).toEqual(four);
    });

    describe('turning Auto on', () => {
      const OFF_WITH_NO_LIST = { enabled: false, candidate_models: [] };
      // No row at all (a rejected body never reaches the store) reads as the defaults.
      const savedRouting = async (store: Awaited<ReturnType<typeof createRouter>>['store']) =>
        (await store.getConfiguration(tenantId))?.manifest.models.auto_routing ?? OFF_WITH_NO_LIST;

      it('rejects turning it on with no saved list, and stays off', async () => {
        const { router, store } = await createRouter();

        const patched = await router.request('/', patchInit({ models: { auto_routing: { enabled: true } } }));

        expect(patched.status).toBe(400);
        expect(await patched.json()).toEqual({
          error: { message: 'Choose at least 3 candidate models before turning on auto model routing.' },
        });
        // A rejected patch writes nothing, not even the default row.
        await expect(store.getConfiguration(tenantId)).resolves.toBeUndefined();
      });

      it('turns on with a saved valid list', async () => {
        const { router, store } = await createRouter();
        await router.request('/', patchInit({ models: { auto_routing: { candidate_models: four } } }));

        const patched = await router.request('/', patchInit({ models: { auto_routing: { enabled: true } } }));

        expect(patched.status).toBe(200);
        expect(await savedRouting(store)).toEqual({ enabled: true, candidate_models: four });
      });

      it('turns on and sets the list in one request, saving neither when the list is invalid', async () => {
        const { router, store } = await createRouter();

        const rejected = await router.request(
          '/',
          patchInit({ models: { auto_routing: { enabled: true, candidate_models: modelNames(2) } } }),
        );
        expect(rejected.status).toBe(400);
        expect(await savedRouting(store)).toEqual(OFF_WITH_NO_LIST);

        const saved = await router.request(
          '/',
          patchInit({ models: { auto_routing: { enabled: true, candidate_models: four } } }),
        );
        expect(saved.status).toBe(200);
        expect(await savedRouting(store)).toEqual({ enabled: true, candidate_models: four });
      });

      it('rejects turning it on while the saved list is no longer accessible', async () => {
        const { router, store, db } = await createRouter();
        await router.request('/', patchInit({ models: { auto_routing: { candidate_models: four } } }));
        const withNoModels = createConfigurationRouter({
          resolveConfigurationStore: () => store,
          resolveModelProviderStore: () => new ListedModelsStore({ db, names: [] }),
          resolveModelRouting: platformModelRouting,
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
        });

        const patched = await withNoModels.request('/', patchInit({ models: { auto_routing: { enabled: true } } }));

        expect(patched.status).toBe(400);
        expect(await savedRouting(store)).toEqual({ enabled: false, candidate_models: four });
      });

      it('rejects turning it on when model routing is off for the tenant', async () => {
        Reflect.set(configuration, 'TRUEFOUNDRY_MODEL_ROUTING', undefined);
        const { router, store } = await createRouter();

        const patched = await router.request('/', patchInit({ models: { auto_routing: { enabled: true } } }));

        expect(patched.status).toBe(400);
        expect(await patched.json()).toEqual({ error: { message: 'Model routing is not enabled for this tenant.' } });
        expect(await savedRouting(store)).toEqual(OFF_WITH_NO_LIST);
      });

      it('turns off without checking the list or access, clearing the saved list', async () => {
        const { router, store, db } = await createRouter();
        await router.request('/', patchInit({ models: { auto_routing: { enabled: true, candidate_models: four } } }));
        const withNoModels = createConfigurationRouter({
          resolveConfigurationStore: () => store,
          resolveModelProviderStore: () => new ListedModelsStore({ db, names: [] }),
          resolveModelRouting: platformModelRouting,
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
        });

        const switchedOff = await withNoModels.request(
          '/',
          patchInit({ models: { auto_routing: { enabled: false } } }),
        );

        expect(switchedOff.status).toBe(200);
        expect(await savedRouting(store)).toEqual(OFF_WITH_NO_LIST);
      });

      it('replaces the list while on, and refuses a replacement that is invalid', async () => {
        const { router, store } = await createRouter();
        await router.request('/', patchInit({ models: { auto_routing: { enabled: true, candidate_models: four } } }));

        const replaced = await router.request(
          '/',
          patchInit({ models: { auto_routing: { candidate_models: modelNames(5) } } }),
        );
        expect(replaced.status).toBe(200);
        expect(await savedRouting(store)).toEqual({ enabled: true, candidate_models: modelNames(5) });

        const refused = await router.request('/', patchInit({ models: { auto_routing: { candidate_models: [] } } }));
        expect(refused.status).toBe(400);
        expect(await savedRouting(store)).toEqual({ enabled: true, candidate_models: modelNames(5) });
      });

      it('patching another switch is not blocked by an Auto list that has gone stale', async () => {
        const { router, store, db } = await createRouter();
        await router.request('/', patchInit({ models: { auto_routing: { enabled: true, candidate_models: four } } }));
        const withNoModels = createConfigurationRouter({
          resolveConfigurationStore: () => store,
          resolveModelProviderStore: () => new ListedModelsStore({ db, names: [] }),
          resolveModelRouting: platformModelRouting,
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
        });

        const patched = await withNoModels.request('/', patchInit({ web_search: { enabled: false } }));

        expect(patched.status).toBe(200);
        expect(await savedRouting(store)).toEqual({ enabled: true, candidate_models: four });
      });
    });

    it('accepts 3 to 10 distinct models and rejects anything else, including an empty list, keeping the saved list', async () => {
      const { router, store } = await createRouter();
      await router.request('/', patchInit({ models: { auto_routing: { candidate_models: four } } }));
      const repeated = Array.from({ length: 4 }, () => 'acct/model-0');

      for (const tooFew of [[], modelNames(2), repeated, modelNames(11)]) {
        const rejected = await router.request(
          '/',
          patchInit({ models: { auto_routing: { candidate_models: tooFew } } }),
        );
        expect(rejected.status).toBe(400);
      }
      expect(await savedList(store)).toEqual(four);

      const ten = await router.request(
        '/',
        patchInit({ models: { auto_routing: { candidate_models: modelNames(10) } } }),
      );
      expect(ten.status).toBe(200);
    });

    it('rejects names that are not account/model, and null', async () => {
      const { router } = await createRouter();

      for (const candidate_models of [['sonnet'], ['acct/'], ['acct/team/sonnet'], null]) {
        const rejected = await router.request('/', patchInit({ models: { auto_routing: { candidate_models } } }));
        expect(rejected.status).toBe(400);
      }
    });

    it('rejects models the admin has no access to, and saves nothing', async () => {
      const { router, store } = await createRouter({ accessibleModels: four });
      const lacking = ['acct/model-0', 'acct/model-1', 'acct/model-2', 'acct/secret-a', 'acct/secret-b'];

      const patched = await router.request('/', patchInit({ models: { auto_routing: { candidate_models: lacking } } }));

      expect(patched.status).toBe(400);
      expect(await patched.json()).toEqual({
        error: {
          message: 'You do not have access to all candidate models in the provided list.',
        },
      });
      expect(await savedList(store)).toEqual([]);
    });

    describe('with model routing set up for the tenant', () => {
      // flash covers basic and standard, argon covers advanced, fable covers frontier.
      const canonicalModels = {
        'acct/flash': 'google/gemini-3-8-flash',
        'acct/argon': 'google/gemini-4-argon',
        'acct/fable': 'anthropic/claude-fable-5-2',
        'acct/haiku': 'anthropic/claude-haiku-5-5',
        'acct/haiku-2': 'anthropic/claude-haiku-5-5',
        'acct/fable-2': 'anthropic/claude-fable-5-2',
        'acct/fable-3': 'anthropic/claude-fable-5-2',
        'acct/fable-4': 'anthropic/claude-fable-5-2',
        'acct/other': 'unlisted/other-model',
      };
      const accessibleModels = Object.keys(canonicalModels);
      const patchList = (router: Awaited<ReturnType<typeof createRouter>>['router'], candidate_models: string[]) =>
        router.request('/', patchInit({ models: { auto_routing: { candidate_models } } }));

      it('rejects a list that leaves a routing category without a model, naming it, and saves nothing', async () => {
        const { router, store } = await createRouter({ accessibleModels, canonicalModels });

        const noFrontier = await patchList(router, ['acct/flash', 'acct/argon', 'acct/haiku', 'acct/haiku-2']);
        expect(noFrontier.status).toBe(400);
        expect(await noFrontier.json()).toEqual({
          error: {
            message: "The selected models don't cover every tier. Add a model for the Frontier tier.",
          },
        });

        const onlyFrontier = await patchList(router, ['acct/fable', 'acct/fable-2', 'acct/fable-3', 'acct/fable-4']);
        expect(await onlyFrontier.json()).toEqual({
          error: {
            message:
              "The selected models don't cover every tier. Add a model for each of these tiers: Basic, Standard, and Advanced.",
          },
        });
        expect(await savedList(store)).toEqual([]);
      });

      it('rejects a list with a model that cannot be routed to, without naming it, and saves nothing', async () => {
        const { router, store } = await createRouter({ accessibleModels, canonicalModels });

        const response = await patchList(router, ['acct/flash', 'acct/argon', 'acct/fable', 'acct/other']);

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
          error: { message: 'candidate_models must only contain models that support Auto routing' },
        });
        expect(await savedList(store)).toEqual([]);
      });

      it('accepts a list that covers every category', async () => {
        const { router, store } = await createRouter({ accessibleModels, canonicalModels });
        const covering = ['acct/flash', 'acct/argon', 'acct/fable', 'acct/haiku'];

        expect((await patchList(router, covering)).status).toBe(200);
        expect(await savedList(store)).toEqual(covering);
      });
    });
  });

  it('PATCH leaves switches the body does not mention', async () => {
    const { router, store } = await createRouter();

    await router.request('/', patchInit({ web_search: { enabled: false } }));
    const empty = await router.request('/', patchInit({}));
    expect(empty.status).toBe(200);

    await expect(store.getConfiguration(STANDALONE_REQUEST_CONTEXT.tenant_id)).resolves.toMatchObject({
      manifest: { web_search: { enabled: false }, memory: { enabled: true } },
    });
  });

  it('GET does not roll back an update that landed while it was in flight', async () => {
    const { store, db } = await createRouter();
    const tenant_id = STANDALONE_REQUEST_CONTEXT.tenant_id;
    // Stands in for a PATCH committing after the GET found no row.
    const racingStore: IConfigurationStore = {
      getConfiguration: tenant => store.getConfiguration(tenant),
      upsertConfiguration: input => store.upsertConfiguration(input),
      getOrCreateConfiguration: async input => {
        await store.upsertConfiguration({
          tenant_id,
          manifest: {
            web_search: { enabled: false },
            memory: { enabled: false },
            models: { names: [], auto_routing: { enabled: true, candidate_models: [] } },
          },
        });
        return await store.getOrCreateConfiguration(input);
      },
      listTenantIdsWithFeatureEnabled: feature => store.listTenantIdsWithFeatureEnabled(feature),
    };
    const router = createConfigurationRouter({
      resolveConfigurationStore: () => racingStore,
      resolveModelProviderStore: () => new ListedModelsStore({ db, names: [] }),
      resolveModelRouting: platformModelRouting,
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
    });

    const response = await router.request('/');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { manifest: { web_search: { enabled: false }, memory: { enabled: false } } },
    });
    await expect(store.getConfiguration(tenant_id)).resolves.toMatchObject({
      manifest: { web_search: { enabled: false }, memory: { enabled: false } },
    });
  });

  it('seeds memory on into a row saved without it, keeping the switches it has', async () => {
    const { router, db } = await createRouter();
    const tenant_id = STANDALONE_REQUEST_CONTEXT.tenant_id;
    await sql`INSERT INTO configuration (tenant_id, manifest, updated_at)
      VALUES (${tenant_id}, jsonb('{"web_search":{"enabled":false}}'), ${new Date().toISOString()})`.execute(db);

    const read = await router.request('/');
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      data: { manifest: { web_search: { enabled: false }, memory: { enabled: true } } },
    });

    // Aliased away from `manifest` so the raw stored document is read.
    const stored = await sql<{
      raw: string;
    }>`SELECT json(manifest) AS raw FROM configuration WHERE tenant_id = ${tenant_id}`.execute(db);
    expect(JSON.parse(stored.rows[0]?.raw ?? 'null')).toEqual({
      web_search: { enabled: false },
      memory: { enabled: true },
      models: { names: [], auto_routing: { enabled: false, candidate_models: [] } },
    });
  });

  it('PATCH updates models.names, deduplicating names and preserving them on other patches', async () => {
    const names = ['acct/model-a', 'acct/model-b'];
    const { router } = await createRouter({ accessibleModels: names });

    const patched = await router.request(
      '/',
      patchInit({ models: { names: ['acct/model-a', 'acct/model-b', 'acct/model-a'] } }),
    );
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      data: { manifest: { models: { names: ['acct/model-a', 'acct/model-b'] } } },
    });

    const otherPatch = await router.request('/', patchInit({ web_search: { enabled: false } }));
    expect(otherPatch.status).toBe(200);
    expect(await otherPatch.json()).toMatchObject({
      data: {
        manifest: {
          web_search: { enabled: false },
          models: { names: ['acct/model-a', 'acct/model-b'] },
        },
      },
    });
  });

  it('PATCH rejects models.names containing an inaccessible or malformed model name', async () => {
    const { router } = await createRouter({ accessibleModels: ['acct/model-a'] });

    const inaccessible = await router.request('/', patchInit({ models: { names: ['acct/model-a', 'acct/missing'] } }));
    expect(inaccessible.status).toBe(400);
    expect(await inaccessible.json()).toEqual({
      error: { message: 'You do not have access to all models in the provided list.' },
    });

    const malformed = await router.request('/', patchInit({ models: { names: ['not-an-fqn'] } }));
    expect(malformed.status).toBe(400);
  });

  it('PATCH rejects a switch the server does not know about', async () => {
    const { router } = await createRouter();
    const patched = await router.request(
      '/',
      patchInit({ web_search: { enabled: true }, sandbox: { enabled: false } }),
    );
    expect(patched.status).toBe(400);
  });

  it('PATCH rejects Auto candidate_models outside models.names', async () => {
    const { router } = await createRouter({ resolveModelRouting: availableModelRouting });
    const allowed = modelNames(4);
    const saved = await router.request('/', patchInit({ models: { names: allowed } }));
    expect(saved.status).toBe(200);

    const rejected = await router.request(
      '/',
      patchInit({ models: { auto_routing: { enabled: true, candidate_models: [...allowed, 'acct/model-5'] } } }),
    );
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({
      error: { message: 'Auto candidate models must be included in the tenant’s allowed models.' },
    });
  });

  it('PATCH clears Auto candidates when Auto is turned off', async () => {
    const { router } = await createRouter({ resolveModelRouting: availableModelRouting });
    const five = modelNames(5);
    const enabled = await router.request(
      '/',
      patchInit({ models: { names: five, auto_routing: { enabled: true, candidate_models: five } } }),
    );
    expect(enabled.status).toBe(200);

    const disabled = await router.request('/', patchInit({ models: { auto_routing: { enabled: false } } }));
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toMatchObject({
      data: {
        manifest: {
          models: { names: five, auto_routing: { enabled: false, candidate_models: [] } },
        },
      },
    });
  });

  it('PATCH drops Auto candidates removed from models.names when Auto is off', async () => {
    const { router } = await createRouter({ resolveModelRouting: availableModelRouting });
    const initial = modelNames(5);
    const saved = await router.request(
      '/',
      patchInit({
        models: { names: initial, auto_routing: { enabled: false, candidate_models: modelNames(4) } },
      }),
    );
    expect(saved.status).toBe(200);

    const shrunk = await router.request('/', patchInit({ models: { names: ['acct/model-0', 'acct/model-1'] } }));
    expect(shrunk.status).toBe(200);
    expect(await shrunk.json()).toMatchObject({
      data: {
        manifest: {
          models: {
            names: ['acct/model-0', 'acct/model-1'],
            auto_routing: { enabled: false, candidate_models: ['acct/model-0', 'acct/model-1'] },
          },
        },
      },
    });
  });

  it('PATCH drops Auto candidates removed from models.names when Auto is on, and rejects if coverage breaks', async () => {
    const { router } = await createRouter({ resolveModelRouting: availableModelRouting });
    // 5 models: model-0 and model-4 share the same routing tier, so removing model-4 keeps every tier covered.
    const five = modelNames(5);
    const enabled = await router.request(
      '/',
      patchInit({
        models: { names: five, auto_routing: { enabled: true, candidate_models: five } },
      }),
    );
    expect(enabled.status).toBe(200);

    const stillCovered = await router.request('/', patchInit({ models: { names: modelNames(4) } }));
    expect(stillCovered.status).toBe(200);
    expect(await stillCovered.json()).toMatchObject({
      data: {
        manifest: {
          models: {
            names: modelNames(4),
            auto_routing: { enabled: true, candidate_models: modelNames(4) },
          },
        },
      },
    });

    // Removing more models drops below the minimum required candidates while Auto is on.
    const tooFew = await router.request('/', patchInit({ models: { names: modelNames(2) } }));
    expect(tooFew.status).toBe(400);
  });

  it('PATCH models.names still drops Auto candidates when model routing was later disabled', async () => {
    let routing: Awaited<ReturnType<ResolveModelRouting>> = await availableModelRouting('tenant');
    const { router } = await createRouter({ resolveModelRouting: () => Promise.resolve(routing) });
    const five = modelNames(5);
    const enabled = await router.request(
      '/',
      patchInit({ models: { names: five, auto_routing: { enabled: true, candidate_models: five } } }),
    );
    expect(enabled.status).toBe(200);

    routing = { status: 'unavailable', reason: 'not_enabled' };
    const shrunk = await router.request('/', patchInit({ models: { names: modelNames(4) } }));
    expect(shrunk.status).toBe(200);
    expect(await shrunk.json()).toMatchObject({
      data: {
        manifest: {
          models: {
            names: modelNames(4),
            auto_routing: { enabled: true, candidate_models: modelNames(4) },
          },
        },
      },
    });
  });
});
