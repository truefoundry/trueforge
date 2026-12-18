import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { createLogger } from 'winston';
import type { AgentRecord } from '../../../src/db/agentStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import type { CatalogTrueFoundryModelProvider } from '../../../src/schemas/modelCatalog';
import { ACTOR_AUTHORIZATION_HEADER, createTrueFoundryRequestContext } from '../../../src/truefoundry/accessToken';
import { X_TFY_CONVERSATION_ID, X_TFY_METADATA } from '../../../src/truefoundry/gatewayMetadata';
import { TrueFoundryModelProviderStore } from '../../../src/truefoundry/TrueFoundryModelProviderStore';
import type { TrueFoundryServiceFoundryServerClient } from '../../../src/truefoundry/TrueFoundryServiceFoundryServerClient';

const TENANT = 'acme';
const CALLER_TOKEN = 'caller-token';
const SUBJECT_TOKEN = 'subject-token';
const ACTOR_TOKEN = 'actor-token';

const AGENT: AgentRecord = {
  id: 'agent-1',
  tenant_id: TENANT,
  name: 'named',
  description: 'Test agent.',
  manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'p/m' } }),
  external_id: 'ext-agent',
  created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'User' },
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

/** A DB store with no selection rows, so the gateway list is returned unfiltered. */
async function createEmptySelectionStore(): Promise<SqliteModelProviderStore> {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  return new SqliteModelProviderStore(db);
}

describe('TrueFoundryModelProviderStore authorization', () => {
  it('lists with the actor token and invokes with the caller credential when delegated', async () => {
    const client = {
      listProviderIntegrations: jest.fn().mockResolvedValue([
        {
          name: 'gpt-4',
          manifest: { model_types: ['chat'] },
          providerAccount: { name: 'openai-main' },
        },
      ]),
      listGatewayInstallations: jest
        .fn()
        .mockResolvedValue([{ isDefault: true, manifest: { url: 'https://gateway.example' } }]),
      vendToken: jest.fn().mockResolvedValue({ subjectToken: SUBJECT_TOKEN, actorToken: ACTOR_TOKEN }),
    } as unknown as TrueFoundryServiceFoundryServerClient;

    const store = new TrueFoundryModelProviderStore({
      inner: await createEmptySelectionStore(),
      client,
      requestContext: createTrueFoundryRequestContext({
        tenant_id: TENANT,
        subject: { id: 'user-1', type: 'user', display_name: 'User' },
        roles: [],
        user_credential: CALLER_TOKEN,
      }),
      agent: AGENT,
      logger: createLogger({ silent: true }),
    });

    const providers = await store.listProviders({ tenant_id: TENANT });

    expect(client.listProviderIntegrations).toHaveBeenCalledWith(expect.objectContaining({ accessToken: ACTOR_TOKEN }));
    expect(client.listGatewayInstallations).toHaveBeenCalledWith(ACTOR_TOKEN);
    expect(client.vendToken).toHaveBeenCalledTimes(1);
    expect(providers).toHaveLength(1);
    expect(providers[0]?.manifest).toMatchObject({
      type: 'truefoundry',
      base_url: 'https://gateway.example',
      auth: { api_key: CALLER_TOKEN },
    });
    expect(providers[0]?.manifest).not.toHaveProperty('headers');

    const provider = providers[0];
    if (provider === undefined) {
      throw new Error('expected a provider');
    }
    const headers = await store.resolveInvokeHeaders({
      record: provider,
      turnMetadata: { sessionId: 'sess-1', turnId: 'turn-1', agent: { id: 'agent-1', name: 'named' } },
    });
    expect(headers[ACTOR_AUTHORIZATION_HEADER]).toBe(`Bearer ${ACTOR_TOKEN}`);
    expect(headers['Authorization']).toBeUndefined();
    expect(headers[X_TFY_CONVERSATION_ID]).toBe('sess-1');
    expect(JSON.parse(headers[X_TFY_METADATA] ?? '')).toMatchObject({
      'tfg.session_id': 'sess-1',
      'tfg.agent_id': 'agent-1',
    });
    expect(client.vendToken).toHaveBeenCalledTimes(1);
  });

  it('uses the subject token as api_key and sends no actor header when exchanged', async () => {
    const client = {
      listProviderIntegrations: jest.fn().mockResolvedValue([
        {
          name: 'gpt-4',
          manifest: { model_types: ['chat'] },
          providerAccount: { name: 'openai-main' },
        },
      ]),
      listGatewayInstallations: jest
        .fn()
        .mockResolvedValue([{ isDefault: true, manifest: { url: 'https://gateway.example' } }]),
      vendToken: jest.fn().mockResolvedValue({ subjectToken: SUBJECT_TOKEN, actorToken: ACTOR_TOKEN }),
    } as unknown as TrueFoundryServiceFoundryServerClient;

    const store = new TrueFoundryModelProviderStore({
      inner: await createEmptySelectionStore(),
      client,
      requestContext: createTrueFoundryRequestContext({
        tenant_id: TENANT,
        subject: { id: 'user-1', type: 'user', display_name: 'User' },
        roles: [],
        user_credential: null,
      }),
      agent: AGENT,
      logger: createLogger({ silent: true }),
    });

    const providers = await store.listProviders({ tenant_id: TENANT });
    expect(client.listProviderIntegrations).toHaveBeenCalledWith(expect.objectContaining({ accessToken: ACTOR_TOKEN }));
    expect(providers[0]?.manifest).toMatchObject({ auth: { api_key: SUBJECT_TOKEN } });
    const provider = providers[0];
    if (provider === undefined) {
      throw new Error('expected a provider');
    }
    await expect(store.resolveInvokeHeaders({ record: provider })).resolves.toEqual({});
    expect(client.vendToken).toHaveBeenCalledTimes(1);
  });
});

describe('TrueFoundryModelProviderStore seedSelection', () => {
  const catalog: CatalogTrueFoundryModelProvider[] = [
    {
      type: 'truefoundry',
      name: 'acct-a',
      models: [
        { name: 'a1', model_id: 'acct-a/a1', properties: { context_length: 1000 } },
        { name: 'a2', model_id: 'acct-a/a2', properties: {} },
      ],
    },
    { type: 'truefoundry', name: 'acct-b', models: [{ name: 'b1', model_id: 'acct-b/b1', properties: {} }] },
  ];

  async function createSeedableStore() {
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    const inner = new SqliteModelProviderStore(db);
    const client = {
      listProviderIntegrations: jest.fn(),
      listGatewayInstallations: jest.fn(),
      vendToken: jest.fn(),
    } as unknown as TrueFoundryServiceFoundryServerClient;
    const store = new TrueFoundryModelProviderStore({
      inner,
      client,
      requestContext: createTrueFoundryRequestContext({
        tenant_id: TENANT,
        subject: { id: 'user-1', type: 'user', display_name: 'User' },
        roles: [],
        user_credential: CALLER_TOKEN,
      }),
      agent: undefined,
      logger: createLogger({ silent: true }),
    });
    return { db, inner, store };
  }

  it('stores every gateway account with its models when nothing is stored yet', async () => {
    const { db, inner, store } = await createSeedableStore();

    await db.transaction().execute(transaction => store.seedSelection({ tenant_id: TENANT, catalog }, transaction));

    const rows = await inner.listProviders({ tenant_id: TENANT });
    expect(rows.map(row => row.name)).toEqual(['acct-a', 'acct-b']);
    expect(rows[0]?.manifest).toEqual({
      type: 'truefoundry',
      name: 'acct-a',
      models: [
        { name: 'a1', model_id: 'acct-a/a1', properties: {} },
        { name: 'a2', model_id: 'acct-a/a2', properties: {} },
      ],
    });
  });

  it('leaves an existing selection untouched', async () => {
    const { db, inner, store } = await createSeedableStore();
    await inner.upsertProvider({
      tenant_id: TENANT,
      name: 'acct-a',
      manifest: {
        type: 'truefoundry',
        name: 'acct-a',
        models: [{ name: 'a1', model_id: 'acct-a/a1', properties: {} }],
      },
    });

    await db.transaction().execute(transaction => store.seedSelection({ tenant_id: TENANT, catalog }, transaction));

    const rows = await inner.listProviders({ tenant_id: TENANT });
    expect(rows.map(row => row.name)).toEqual(['acct-a']);
    expect(rows[0]?.manifest.models.map(model => model.name)).toEqual(['a1']);
  });
});
