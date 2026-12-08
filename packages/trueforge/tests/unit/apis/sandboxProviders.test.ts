import { createLogger } from 'winston';
import { createCatalogRouter } from '../../../src/apis/catalog';
import { createSandboxProvidersRouter } from '../../../src/apis/sandboxProviders';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { McpCatalog } from '../../../src/catalog/McpCatalog';
import { MemoryCatalog } from '../../../src/catalog/MemoryCatalog';
import { ModelCatalog } from '../../../src/catalog/ModelCatalog';
import { SandboxCatalog } from '../../../src/catalog/SandboxCatalog';
import { SkillCatalog } from '../../../src/catalog/SkillCatalog';
import { WebSearchCatalog } from '../../../src/catalog/WebSearchCatalog';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import type { ISandboxProviderStore } from '../../../src/db/sandboxProviderStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { RESERVED_SANDBOX_ENVIRONMENT_NAME } from '../../../src/schemas/sandboxEnvironment';
import { toRedactedSecretValue } from '../../../src/utils/secretRedaction';

jest.mock('../../../src/sandbox/providerUtils', () => {
  const actual = jest.requireActual<typeof import('../../../src/sandbox/providerUtils')>(
    '../../../src/sandbox/providerUtils',
  );
  return {
    ...actual,
    validateSandboxProviderAccess: jest.fn(async () => undefined),
  };
});

const logger = createLogger({ silent: true });

const putBody = {
  type: 'daytona' as const,
  auth: { api_key: 'dtn-test-secret' },
  exec_timeout_ms: 60000,
  auto_stop_interval_in_minutes: 5,
  auto_archive_interval_in_minutes: 60,
  auto_delete_interval_in_minutes: 7200,
};

const putBodyWire = {
  manifest: {
    ...putBody,
    auth: { api_key: toRedactedSecretValue(putBody.auth.api_key) },
  },
};

function wrapManifest(manifest: unknown) {
  return { manifest };
}

function putInit(manifest: unknown): RequestInit {
  return {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(wrapManifest(manifest)),
  };
}

async function createRouters(): Promise<{
  settingsRouter: ReturnType<typeof createSandboxProvidersRouter>;
  sandboxProviderStore: ISandboxProviderStore;
  sandboxEnvironmentStore: SqliteSandboxEnvironmentStore;
}> {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const sandboxProviderStore = new SqliteSandboxProviderStore(db);
  const sandboxEnvironmentStore = new SqliteSandboxEnvironmentStore(db);
  return {
    settingsRouter: createSandboxProvidersRouter({
      sandboxProviderStore,
      sandboxEnvironmentStore,
      withTransaction: callback => db.transaction().execute(callback),
      logger,
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
    }),
    sandboxProviderStore,
    sandboxEnvironmentStore,
  };
}

describe('sandboxProviders router', () => {
  let settingsRouter: ReturnType<typeof createSandboxProvidersRouter>;
  let catalogRouter: ReturnType<typeof createCatalogRouter>;
  let sandboxProviderStore: SqliteSandboxProviderStore;

  beforeAll(async () => {
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    sandboxProviderStore = new SqliteSandboxProviderStore(db);
    settingsRouter = createSandboxProvidersRouter({
      sandboxProviderStore,
      sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
      withTransaction: callback => db.transaction().execute(callback),
      logger,
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
    });
    catalogRouter = createCatalogRouter({
      modelCatalog: ModelCatalog.load(),
      mcpCatalog: McpCatalog.load(),
      skillCatalog: SkillCatalog.load(),
      sandboxCatalog: SandboxCatalog.load(),
      webSearchCatalog: WebSearchCatalog.load(),
      memoryCatalog: MemoryCatalog.load(),
    });
  });

  it('GET /catalogs/sandbox-providers returns the shipped catalog verbatim', async () => {
    const response = await catalogRouter.request('/sandbox-providers');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [...SandboxCatalog.load().list()] });
  });

  it('GET / returns 404 when none configured', async () => {
    const response = await settingsRouter.request('/');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { message: 'No sandbox provider configured' } });
  });

  it('GET / returns 404 when only an env-managed truefoundry provider exists', async () => {
    const { settingsRouter: router, sandboxProviderStore: store } = await createRouters();
    await store.upsertSandboxProvider({
      tenant_id: 'default',
      manifest: {
        type: 'truefoundry',
        server_url: 'http://sandbox-server',
        nats_bridge_url: 'ws://nats-bridge',
        exec_timeout_ms: 60_000,
      },
    });

    const response = await router.request('/');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { message: 'No sandbox provider configured' } });
  });

  it('PUT upserts credentials + default env, GET returns redacted auth', async () => {
    const put = await settingsRouter.request('/', putInit(putBody));
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ data: putBodyWire });

    const get = await settingsRouter.request('/');
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({ data: putBodyWire });

    const stored = await sandboxProviderStore.getSandboxProvider('default');
    expect(stored?.manifest).toEqual(putBody);
  });

  it('PUT rejects invalid bodies at the Zod layer', async () => {
    const { auth: _auth, ...withoutAuth } = putBody;
    const missingAuth = await settingsRouter.request('/', putInit(withoutAuth));
    expect(missingAuth.status).toBe(400);
  });
});

describe('sandboxProviders router with E2B', () => {
  const e2bBody = {
    type: 'e2b' as const,
    auth: { api_key: 'e2b-test-secret' },
    exec_timeout_ms: 60000,
    sandbox_timeout_ms: 600000,
  };

  it('PUT stores the E2B manifest, redacts the key, and builds the reserved env for E2B', async () => {
    const { settingsRouter, sandboxProviderStore, sandboxEnvironmentStore } = await createRouters();

    const put = await settingsRouter.request('/', putInit(e2bBody));
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({
      data: { manifest: { ...e2bBody, auth: { api_key: toRedactedSecretValue(e2bBody.auth.api_key) } } },
    });
    expect((await sandboxProviderStore.getSandboxProvider('default'))?.manifest).toEqual(e2bBody);

    const reserved = await sandboxEnvironmentStore.getEnvironment({
      tenant_id: 'default',
      name: RESERVED_SANDBOX_ENVIRONMENT_NAME,
    });
    expect(reserved?.version.status).toBe('pending');
    expect(reserved?.version.manifest.sandbox_provider).toBe('e2b');
  });

  it('GET returns the stored E2B manifest with a redacted key', async () => {
    const { settingsRouter } = await createRouters();
    await settingsRouter.request('/', putInit(e2bBody));

    const get = await settingsRouter.request('/');
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({
      data: { manifest: { ...e2bBody, auth: { api_key: toRedactedSecretValue(e2bBody.auth.api_key) } } },
    });
  });

  it('rejects a tenant-supplied E2B domain, which only the operator may set', async () => {
    const { settingsRouter } = await createRouters();

    const res = await settingsRouter.request('/', putInit({ ...e2bBody, domain: 'e2b.example.com' }));

    expect(res.status).toBe(400);
  });

  it('rejects an E2B body missing the sandbox timeout', async () => {
    const { settingsRouter } = await createRouters();
    const { sandbox_timeout_ms: _timeout, ...invalid } = e2bBody;

    expect((await settingsRouter.request('/', putInit(invalid))).status).toBe(400);
  });

  it('does not reuse the stored Daytona key when switching to E2B with a redacted key', async () => {
    const { settingsRouter } = await createRouters();
    await settingsRouter.request('/', putInit(putBody));

    const switched = await settingsRouter.request(
      '/',
      putInit({ ...e2bBody, auth: { api_key: toRedactedSecretValue(putBody.auth.api_key) } }),
    );

    expect(switched.status).toBe(400);
  });

  it('rebuilds the reserved env for the new backend when switching from Daytona to E2B', async () => {
    const { settingsRouter, sandboxEnvironmentStore } = await createRouters();
    await settingsRouter.request('/', putInit(putBody));
    const before = await sandboxEnvironmentStore.getEnvironment({
      tenant_id: 'default',
      name: RESERVED_SANDBOX_ENVIRONMENT_NAME,
    });
    expect(before?.version.manifest.sandbox_provider).toBe('daytona');

    await settingsRouter.request('/', putInit(e2bBody));

    const after = await sandboxEnvironmentStore.getEnvironment({
      tenant_id: 'default',
      name: RESERVED_SANDBOX_ENVIRONMENT_NAME,
    });
    expect(after?.version.manifest.sandbox_provider).toBe('e2b');
    expect(after?.version.status).toBe('pending');
    expect(after?.version.version).toBe((before?.version.version ?? 0) + 1);
  });
});
