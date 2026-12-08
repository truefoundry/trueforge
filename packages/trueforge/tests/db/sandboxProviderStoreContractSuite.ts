/**
 * Backend-agnostic behavioural contract for ISandboxProviderStore.
 * Runs under jest against a fresh store per test (see backend test files).
 */
import type { ISandboxProviderStore, UpsertSandboxProviderInput } from '../../src/db/sandboxProviderStore';
import type { DaytonaSandboxProvider, E2BSandboxProviderManifest } from '../../src/schemas/sandboxProvider';

const TENANT = 'default';

function manifest(overrides: Partial<DaytonaSandboxProvider> = {}): DaytonaSandboxProvider {
  return {
    type: 'daytona',
    auth: { api_key: 'dtn-test' },
    exec_timeout_ms: 60000,
    auto_stop_interval_in_minutes: 5,
    auto_archive_interval_in_minutes: 60,
    auto_delete_interval_in_minutes: 7200,
    ...overrides,
  };
}

function e2bManifest(overrides: Partial<E2BSandboxProviderManifest> = {}): E2BSandboxProviderManifest {
  return {
    type: 'e2b',
    auth: { api_key: 'e2b-test' },
    domain: 'e2b.example.com',
    exec_timeout_ms: 60000,
    sandbox_timeout_ms: 600000,
    ...overrides,
  };
}

function upsertInput(overrides: Partial<UpsertSandboxProviderInput> = {}): UpsertSandboxProviderInput {
  return {
    tenant_id: TENANT,
    manifest: manifest(),
    ...overrides,
  };
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function runSandboxProviderStoreContractSuite(getStore: () => ISandboxProviderStore): void {
  it('round-trips an E2B manifest, including the optional domain', async () => {
    const store = getStore();
    await store.upsertSandboxProvider(upsertInput({ manifest: e2bManifest() }));
    expect((await store.getSandboxProvider(TENANT))?.manifest).toEqual(e2bManifest());

    const cloud: E2BSandboxProviderManifest = {
      type: 'e2b',
      auth: { api_key: 'e2b-test' },
      exec_timeout_ms: 60000,
      sandbox_timeout_ms: 600000,
    };
    await store.upsertSandboxProvider(upsertInput({ manifest: cloud }));
    expect((await store.getSandboxProvider(TENANT))?.manifest).toEqual(cloud);
  });

  it('upsert creates a provider and round-trips the manifest', async () => {
    const store = getStore();
    const created = await store.upsertSandboxProvider(upsertInput());

    expect(created.tenant_id).toBe(TENANT);
    expect(created.manifest).toEqual(manifest());
    expect(created.created_at).toMatch(ISO_UTC);
    expect(created.updated_at).toBe(created.created_at);

    const fetched = await store.getSandboxProvider(TENANT);
    expect(fetched).toEqual(created);
  });

  it('getSandboxProvider returns undefined when none configured', async () => {
    const store = getStore();
    expect(await store.getSandboxProvider(TENANT)).toBeUndefined();
  });

  it('upsert replaces the whole manifest and preserves created_at', async () => {
    const store = getStore();
    const created = await store.upsertSandboxProvider(upsertInput());

    const replacement = manifest({
      exec_timeout_ms: 120000,
    });
    const updated = await store.upsertSandboxProvider(upsertInput({ manifest: replacement }));

    expect(updated.manifest).toEqual(replacement);
    expect(updated.created_at).toBe(created.created_at);
    expect(Date.parse(updated.updated_at)).toBeGreaterThanOrEqual(Date.parse(created.updated_at));
  });

  it('upsert is scoped to a single tenant', async () => {
    const store = getStore();
    await store.upsertSandboxProvider(upsertInput());
    await store.upsertSandboxProvider(
      upsertInput({ tenant_id: 'other-tenant', manifest: manifest({ exec_timeout_ms: 120000 }) }),
    );

    const forDefault = await store.getSandboxProvider(TENANT);
    const forOther = await store.getSandboxProvider('other-tenant');
    expect(forDefault?.manifest.exec_timeout_ms).toBe(60000);
    expect(forOther?.manifest.exec_timeout_ms).toBe(120000);
  });
}
