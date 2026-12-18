import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { createLogger } from 'winston';
import { createModelProvidersRouter } from '../../../src/apis/modelProviders';
import { createdBySubjectFromRequestContext } from '../../../src/auth/identity';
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
/** Stored as selected, but the mocked gateway does not offer it. */
const UNAVAILABLE_MODEL = 'gpt-retired';

function integration(modelName: string) {
  return { name: modelName, manifest: { model_types: ['chat'] }, providerAccount: { name: ACCOUNT } };
}

function gatewayModel(modelName: string) {
  return { name: modelName, model_id: `${ACCOUNT}/${modelName}`, properties: {} };
}

/** `storedModels` seeds the selection row; leave it out to start from the implicit "everything" state. */
async function createRouter({ candidateModels, storedModels }: { candidateModels: string[]; storedModels?: string[] }) {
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
  const inner = new SqliteModelProviderStore(db);
  if (storedModels !== undefined) {
    await inner.upsertProvider({
      tenant_id: TENANT,
      name: ACCOUNT,
      manifest: { type: 'truefoundry', name: ACCOUNT, models: storedModels.map(gatewayModel) },
    });
  }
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
    inner,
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
  return { router, configurationStore, inner, agentStore, requestContext };
}

async function autoRouting(configurationStore: SqliteConfigurationStore) {
  return (await configurationStore.getConfiguration(TENANT))?.manifest.auto_model_routing;
}

function putInit(modelNames: string[]): RequestInit {
  return {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      manifest: { type: 'truefoundry', name: ACCOUNT, models: modelNames.map(gatewayModel) },
    }),
  };
}

describe('TrueFoundry model provider writes and Auto candidates', () => {
  it('PUT drops the removed models from the Auto candidates and leaves the Auto switch on', async () => {
    const { router, configurationStore } = await createRouter({
      candidateModels: [`${ACCOUNT}/gpt-4`, `${ACCOUNT}/gpt-5`, 'other/model'],
    });

    const response = await router.request('/', putInit(['gpt-4']));

    expect(response.status).toBe(200);
    expect(await autoRouting(configurationStore)).toEqual({
      enabled: true,
      candidate_models: [`${ACCOUNT}/gpt-4`, 'other/model'],
    });
  });

  it('DELETE drops every model of the account from the Auto candidates', async () => {
    const { router, configurationStore } = await createRouter({
      candidateModels: [`${ACCOUNT}/gpt-4`, `${ACCOUNT}/gpt-5`, 'other/model'],
    });

    const response = await router.request(`/${ACCOUNT}`, { method: 'DELETE' });

    expect(response.status).toBe(200);
    expect(await autoRouting(configurationStore)).toEqual({ enabled: true, candidate_models: ['other/model'] });
  });

  it('PUT that keeps every model leaves the offered Auto candidates alone', async () => {
    const candidates = [`${ACCOUNT}/gpt-4`, `${ACCOUNT}/gpt-5`];
    const { router, configurationStore } = await createRouter({ candidateModels: candidates });

    const response = await router.request('/', putInit(['gpt-4', 'gpt-5']));

    expect(response.status).toBe(200);
    expect(await autoRouting(configurationStore)).toEqual({ enabled: true, candidate_models: candidates });
  });

  it('PUT also drops selected models the gateway no longer offers, even when the admin keeps them', async () => {
    const { router, configurationStore } = await createRouter({
      candidateModels: [`${ACCOUNT}/gpt-4`, `${ACCOUNT}/${UNAVAILABLE_MODEL}`, 'other/model'],
      storedModels: ['gpt-4', UNAVAILABLE_MODEL],
    });

    const response = await router.request('/', putInit(['gpt-4', UNAVAILABLE_MODEL]));

    expect(response.status).toBe(200);
    expect(await autoRouting(configurationStore)).toEqual({
      enabled: true,
      candidate_models: [`${ACCOUNT}/gpt-4`, 'other/model'],
    });
  });
});

describe('TrueFoundry refused writes leave the implicit selection alone', () => {
  async function createRouterWithAgentUsing(modelName: string) {
    const routers = await createRouter({ candidateModels: [] });
    await routers.agentStore.createAgent({
      tenant_id: TENANT,
      created_by_subject: createdBySubjectFromRequestContext(routers.requestContext),
      name: 'support',
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: modelName } }),
      external_id: null,
    });
    return routers;
  }

  it('PUT that drops a model an agent uses returns 409 and stores no rows', async () => {
    const { router, inner } = await createRouterWithAgentUsing(`${ACCOUNT}/gpt-5`);

    const response = await router.request('/', putInit(['gpt-4']));

    expect(response.status).toBe(409);
    expect(await inner.listProviders({ tenant_id: TENANT })).toEqual([]);
  });

  it('DELETE of an account an agent uses returns 409 and stores no rows', async () => {
    const { router, inner } = await createRouterWithAgentUsing(`${ACCOUNT}/gpt-4`);

    const response = await router.request(`/${ACCOUNT}`, { method: 'DELETE' });

    expect(response.status).toBe(409);
    expect(await inner.listProviders({ tenant_id: TENANT })).toEqual([]);
  });
});
