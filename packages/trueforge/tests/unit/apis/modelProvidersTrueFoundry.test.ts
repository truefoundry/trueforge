import { createLogger } from 'winston';
import { createModelProvidersRouter } from '../../../src/apis/modelProviders';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { DEFAULT_CONFIGURATION_MANIFEST } from '../../../src/schemas/configuration';
import { createTrueFoundryRequestContext } from '../../../src/truefoundry/accessToken';
import { TrueFoundryModelProviderStore } from '../../../src/truefoundry/TrueFoundryModelProviderStore';
import type { TrueFoundryServiceFoundryServerClient } from '../../../src/truefoundry/TrueFoundryServiceFoundryServerClient';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const TENANT = 'acme';
const ACCOUNT = 'openai-main';

function integration(modelName: string) {
  return { name: modelName, manifest: { model_types: ['chat'] }, providerAccount: { name: ACCOUNT } };
}

function gatewayModel(modelName: string) {
  return { name: modelName, model_id: `${ACCOUNT}/${modelName}`, properties: {} };
}

async function createRouter(candidateModels: string[]) {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const configurationStore = new SqliteConfigurationStore(db);
  await configurationStore.upsertConfiguration({
    tenant_id: TENANT,
    manifest: {
      ...DEFAULT_CONFIGURATION_MANIFEST,
      auto_model_routing: { enabled: true, candidate_models: candidateModels },
    },
  });
  const client = {
    listProviderIntegrations: jest.fn().mockResolvedValue([integration('gpt-4'), integration('gpt-5')]),
    listGatewayInstallations: jest
      .fn()
      .mockResolvedValue([{ isDefault: true, manifest: { url: 'https://gateway.example' } }]),
    vendToken: jest.fn().mockResolvedValue({ subjectToken: 'subject-token', actorToken: 'actor-token' }),
  } as unknown as TrueFoundryServiceFoundryServerClient;
  const requestContext = createTrueFoundryRequestContext({
    tenant_id: TENANT,
    subject: { id: 'user-1', type: 'user', display_name: 'User' },
    roles: [],
    user_credential: 'caller-token',
  });
  const store = new TrueFoundryModelProviderStore({
    inner: new SqliteModelProviderStore(db),
    client,
    requestContext,
    agent: undefined,
    logger: createLogger({ silent: true }),
  });
  const agentStore = new SqliteAgentStore(db);
  const router = mountWithErrorHandler(
    createModelProvidersRouter({
      resolveModelProviderStore: () => store,
      resolveAgentStore: () => agentStore,
      configurationStore,
      withTransaction: callback => db.transaction().execute(callback),
      resolveRequestContext: () => requestContext,
    }),
  );
  return { router, configurationStore };
}

async function autoRouting(configurationStore: SqliteConfigurationStore) {
  return (await configurationStore.getConfiguration(TENANT))?.manifest.auto_model_routing;
}

describe('TrueFoundry model provider writes and Auto candidates', () => {
  it('PUT drops a deselected model from the Auto candidates and leaves the Auto switch on', async () => {
    const { router, configurationStore } = await createRouter([`${ACCOUNT}/gpt-4`, `${ACCOUNT}/gpt-5`, 'other/model']);

    const response = await router.request('/', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ manifest: { type: 'truefoundry', name: ACCOUNT, models: [gatewayModel('gpt-4')] } }),
    });

    expect(response.status).toBe(200);
    expect(await autoRouting(configurationStore)).toEqual({
      enabled: true,
      candidate_models: [`${ACCOUNT}/gpt-4`, 'other/model'],
    });
  });

  it('DELETE drops every model of the account from the Auto candidates', async () => {
    const { router, configurationStore } = await createRouter([`${ACCOUNT}/gpt-4`, `${ACCOUNT}/gpt-5`, 'other/model']);

    const response = await router.request(`/${ACCOUNT}`, { method: 'DELETE' });

    expect(response.status).toBe(200);
    expect(await autoRouting(configurationStore)).toEqual({ enabled: true, candidate_models: ['other/model'] });
  });

  it('PUT that keeps every model leaves the Auto candidates alone', async () => {
    const candidates = [`${ACCOUNT}/gpt-4`, `${ACCOUNT}/gpt-5`];
    const { router, configurationStore } = await createRouter(candidates);

    const response = await router.request('/', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        manifest: { type: 'truefoundry', name: ACCOUNT, models: [gatewayModel('gpt-4'), gatewayModel('gpt-5')] },
      }),
    });

    expect(response.status).toBe(200);
    expect(await autoRouting(configurationStore)).toEqual({ enabled: true, candidate_models: candidates });
  });
});
