/**
 * Backend-agnostic behavioural contract for IConfigurationStore.
 * Runs under jest against a fresh store per test (see backend test files).
 */
import {
  getAutoModelRoutingForTenant,
  isMemoryEnabledForTenant,
  type IConfigurationStore,
} from '../../src/db/configurationStore';
import type { ConfigurationManifest } from '../../src/schemas/configuration';

export interface ConfigurationStoreContractEnv {
  store: IConfigurationStore;
  /** Writes a manifest as raw JSON, the way a server on an older version stores it. */
  insertRawManifest: (input: { tenant_id: string; manifest_json: string }) => Promise<void>;
  /** The stored manifest as parsed JSON, read without going through the store. */
  readRawManifest: (tenant_id: string) => Promise<unknown>;
}

function manifest({ webSearch, memory }: { webSearch: boolean; memory: boolean }): ConfigurationManifest {
  return {
    web_search: { enabled: webSearch },
    memory: { enabled: memory },
    models: { names: [], auto_routing: { enabled: false, candidate_models: [] } },
  };
}

const LEGACY_MANIFEST_JSON = '{"web_search":{"enabled":false}}';
const SEEDED = {
  web_search: { enabled: false },
  memory: { enabled: true },
  models: { names: [], auto_routing: { enabled: false, candidate_models: [] } },
};

export function runConfigurationStoreContractSuite(getEnv: () => ConfigurationStoreContractEnv): void {
  it('lists only tenants whose stored row has the given feature on', async () => {
    const { store } = getEnv();
    await store.upsertConfiguration({ tenant_id: 'both', manifest: manifest({ webSearch: true, memory: true }) });
    await store.upsertConfiguration({ tenant_id: 'search', manifest: manifest({ webSearch: true, memory: false }) });
    await store.upsertConfiguration({ tenant_id: 'memory', manifest: manifest({ webSearch: false, memory: true }) });

    expect((await store.listTenantIdsWithFeatureEnabled('memory')).sort()).toEqual(['both', 'memory']);
    expect((await store.listTenantIdsWithFeatureEnabled('web_search')).sort()).toEqual(['both', 'search']);
  });

  it('drops a tenant once its switch is turned off', async () => {
    const { store } = getEnv();
    await store.upsertConfiguration({ tenant_id: 'acme', manifest: manifest({ webSearch: true, memory: true }) });
    await store.upsertConfiguration({ tenant_id: 'acme', manifest: manifest({ webSearch: true, memory: false }) });

    expect(await store.listTenantIdsWithFeatureEnabled('memory')).toEqual([]);
  });

  it('getConfiguration seeds a missing switch with its default into the stored row', async () => {
    const { store, insertRawManifest, readRawManifest } = getEnv();
    await insertRawManifest({ tenant_id: 'legacy', manifest_json: LEGACY_MANIFEST_JSON });

    expect((await store.getConfiguration('legacy'))?.manifest).toEqual(SEEDED);
    expect(await readRawManifest('legacy')).toEqual(SEEDED);
    await expect(isMemoryEnabledForTenant({ tenant_id: 'legacy', store })).resolves.toBe(true);
    await expect(getAutoModelRoutingForTenant({ tenant_id: 'legacy', store })).resolves.toEqual({
      enabled: false,
      candidate_models: [],
    });
  });

  it('seeds an empty model list into an Auto switch saved without one, keeping the switch as stored', async () => {
    const { store, insertRawManifest, readRawManifest } = getEnv();
    await insertRawManifest({
      tenant_id: 'toggle-only',
      manifest_json:
        '{"web_search":{"enabled":true},"memory":{"enabled":true},"models":{"names":[],"auto_routing":{"enabled":false}}}',
    });

    const expected = {
      web_search: { enabled: true },
      memory: { enabled: true },
      models: { names: [], auto_routing: { enabled: false, candidate_models: [] } },
    };
    expect((await store.getConfiguration('toggle-only'))?.manifest).toEqual(expected);
    expect(await readRawManifest('toggle-only')).toEqual(expected);
  });

  it('does not touch a saved model list when it seeds other fields', async () => {
    const { store, insertRawManifest } = getEnv();
    await insertRawManifest({
      tenant_id: 'listed',
      manifest_json: '{"models":{"auto_routing":{"enabled":true,"candidate_models":["acct/sonnet"]}}}',
    });

    expect((await store.getConfiguration('listed'))?.manifest.models.auto_routing).toEqual({
      enabled: true,
      candidate_models: ['acct/sonnet'],
    });
  });

  it('getOrCreateConfiguration seeds a missing switch without replacing the stored ones', async () => {
    const { store, insertRawManifest, readRawManifest } = getEnv();
    await insertRawManifest({ tenant_id: 'legacy', manifest_json: LEGACY_MANIFEST_JSON });

    const record = await store.getOrCreateConfiguration({
      tenant_id: 'legacy',
      default_manifest: manifest({ webSearch: true, memory: true }),
    });

    expect(record.manifest).toEqual(SEEDED);
    expect(await readRawManifest('legacy')).toEqual(SEEDED);
  });

  it('moves a legacy top-level auto_model_routing key under models.auto_routing on read', async () => {
    const { store, insertRawManifest, readRawManifest } = getEnv();
    await insertRawManifest({
      tenant_id: 'pre-migration',
      manifest_json:
        '{"web_search":{"enabled":true},"memory":{"enabled":false},"auto_model_routing":{"enabled":true,"candidate_models":["acct/sonnet","acct/haiku"]},"models":{"names":["acct/sonnet","acct/haiku"]}}',
    });

    const expected = {
      web_search: { enabled: true },
      memory: { enabled: false },
      models: {
        names: ['acct/sonnet', 'acct/haiku'],
        auto_routing: { enabled: true, candidate_models: ['acct/sonnet', 'acct/haiku'] },
      },
    };
    expect((await store.getConfiguration('pre-migration'))?.manifest).toEqual(expected);
    expect(await readRawManifest('pre-migration')).toEqual(expected);
  });

  it('prefers models.auto_routing and drops a stray top-level auto_model_routing key on read', async () => {
    const { store, insertRawManifest, readRawManifest } = getEnv();
    await insertRawManifest({
      tenant_id: 'both-keys',
      manifest_json:
        '{"web_search":{"enabled":true},"memory":{"enabled":true},"auto_model_routing":{"enabled":false,"candidate_models":[]},"models":{"names":["acct/sonnet"],"auto_routing":{"enabled":true,"candidate_models":["acct/sonnet"]}}}',
    });

    const expected = {
      web_search: { enabled: true },
      memory: { enabled: true },
      models: {
        names: ['acct/sonnet'],
        auto_routing: { enabled: true, candidate_models: ['acct/sonnet'] },
      },
    };
    expect((await store.getConfiguration('both-keys'))?.manifest).toEqual(expected);
    expect(await readRawManifest('both-keys')).toEqual(expected);
  });

  it('leaves a complete row untouched on read', async () => {
    const { store, readRawManifest } = getEnv();
    const saved = await store.upsertConfiguration({
      tenant_id: 'acme',
      manifest: manifest({ webSearch: false, memory: true }),
    });

    expect(await store.getConfiguration('acme')).toEqual(saved);
    expect(await readRawManifest('acme')).toEqual(manifest({ webSearch: false, memory: true }));
  });
}
