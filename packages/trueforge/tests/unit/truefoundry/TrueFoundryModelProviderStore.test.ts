import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { createLogger } from 'winston';
import type { AgentRecord } from '../../../src/db/agentStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { getModelDetails } from '../../../src/runtime/sessionResources';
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

    const provider = await store.getProvider({ tenant_id: TENANT, name: 'openai-main', model_name: 'gpt-4' });

    expect(client.listProviderIntegrations).toHaveBeenCalledWith(expect.objectContaining({ accessToken: ACTOR_TOKEN }));
    expect(client.listGatewayInstallations).toHaveBeenCalledWith(ACTOR_TOKEN);
    expect(client.vendToken).toHaveBeenCalledTimes(1);
    expect(provider?.manifest).toMatchObject({
      type: 'truefoundry',
      base_url: 'https://gateway.example',
    });
    expect(provider?.manifest).not.toHaveProperty('auth');
    expect(provider?.manifest).not.toHaveProperty('headers');
    expect(provider?.gateway_token).toBe(CALLER_TOKEN);
    const { providerConfig } = await getModelDetails({ tenant_id: TENANT, name: 'openai-main/gpt-4', store });
    expect(providerConfig.apiKey).toBe(CALLER_TOKEN);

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

  it('uses the subject token as the gateway token and sends no actor header when exchanged', async () => {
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

    const provider = await store.getProvider({ tenant_id: TENANT, name: 'openai-main', model_name: 'gpt-4' });
    expect(client.listProviderIntegrations).toHaveBeenCalledWith(expect.objectContaining({ accessToken: ACTOR_TOKEN }));
    expect(provider?.gateway_token).toBe(SUBJECT_TOKEN);
    if (provider === undefined) {
      throw new Error('expected a provider');
    }
    await expect(store.resolveInvokeHeaders({ record: provider })).resolves.toEqual({});
    expect(client.vendToken).toHaveBeenCalledTimes(1);
  });

  it('lists no selection when nothing is stored, while listModels still returns every gateway model', async () => {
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

    await expect(store.listProviders({ tenant_id: TENANT })).resolves.toEqual([]);
    const models = await store.listModels({ tenant_id: TENANT });
    expect(models.map(model => model.name)).toEqual(['openai-main/gpt-4']);
  });
});
