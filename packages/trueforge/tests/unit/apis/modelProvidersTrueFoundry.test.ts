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
const OTHER_ACCOUNT = 'anthropic-main';
/** Stored as selected, but the mocked gateway does not offer it. */
const UNAVAILABLE_MODEL = 'gpt-retired';

function integration({ modelName, accountName }: { modelName: string; accountName: string }) {
  return { name: modelName, manifest: { model_types: ['chat'] }, providerAccount: { name: accountName } };
}

function gatewayModel(modelName: string) {
  return { name: modelName, model_id: `${ACCOUNT}/${modelName}`, properties: {} };
}

/** `storedModels` stores the account's selection row; leave it out to start with nothing stored. */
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
    listProviderIntegrations: jest
      .fn()
      .mockResolvedValue([
        integration({ modelName: 'gpt-4', accountName: ACCOUNT }),
        integration({ modelName: 'gpt-5', accountName: ACCOUNT }),
        integration({ modelName: 'claude', accountName: OTHER_ACCOUNT }),
      ]),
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

  it('the first PUT also drops the models of the accounts it does not name', async () => {
    const { router, configurationStore } = await createRouter({
      candidateModels: [`${ACCOUNT}/gpt-4`, `${OTHER_ACCOUNT}/claude`, 'other/model'],
    });

    const response = await router.request('/', putInit(['gpt-4']));

    expect(response.status).toBe(200);
    expect(await autoRouting(configurationStore)).toEqual({
      enabled: true,
      candidate_models: [`${ACCOUNT}/gpt-4`, 'other/model'],
    });
  });

  it('the first PUT is not blocked by an agent that uses another account model', async () => {
    const { router, inner, agentStore, requestContext } = await createRouter({ candidateModels: [] });
    await agentStore.createAgent({
      tenant_id: TENANT,
      created_by_subject: createdBySubjectFromRequestContext(requestContext),
      name: 'support',
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: `${OTHER_ACCOUNT}/claude` } }),
      external_id: null,
    });

    const response = await router.request('/', putInit(['gpt-4', 'gpt-5']));

    expect(response.status).toBe(200);
    expect((await inner.listProviders({ tenant_id: TENANT })).map(row => row.name)).toEqual([ACCOUNT]);
  });

  it('DELETE drops every model of the account from the Auto candidates', async () => {
    const { router, configurationStore } = await createRouter({
      candidateModels: [`${ACCOUNT}/gpt-4`, `${ACCOUNT}/gpt-5`, 'other/model'],
      storedModels: ['gpt-4', 'gpt-5'],
    });

    const response = await router.request(`/${ACCOUNT}`, { method: 'DELETE' });

    expect(response.status).toBe(200);
    expect(await autoRouting(configurationStore)).toEqual({ enabled: true, candidate_models: ['other/model'] });
  });

  it('PUT that keeps every model of the account leaves the offered Auto candidates alone', async () => {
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

describe('TrueFoundry refused writes store nothing', () => {
  async function createRouterWithAgentUsing({
    modelName,
    storedModels,
  }: {
    modelName: string;
    storedModels?: string[];
  }) {
    const routers = await createRouter({
      candidateModels: [],
      ...(storedModels === undefined ? {} : { storedModels }),
    });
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

  it('PUT that drops a stored model an agent uses still succeeds', async () => {
    const { router, inner } = await createRouterWithAgentUsing({
      modelName: `${ACCOUNT}/gpt-5`,
      storedModels: ['gpt-4', 'gpt-5'],
    });

    const response = await router.request('/', putInit(['gpt-4']));

    expect(response.status).toBe(200);
    const rows = await inner.listProviders({ tenant_id: TENANT });
    expect(rows.map(row => row.manifest.models.map(model => model.name))).toEqual([['gpt-4']]);
  });

  it('DELETE of an account an agent uses returns 409 and keeps the stored row', async () => {
    const { router, inner } = await createRouterWithAgentUsing({
      modelName: `${ACCOUNT}/gpt-4`,
      storedModels: ['gpt-4', 'gpt-5'],
    });

    const response = await router.request(`/${ACCOUNT}`, { method: 'DELETE' });

    expect(response.status).toBe(409);
    expect((await inner.listProviders({ tenant_id: TENANT })).map(row => row.name)).toEqual([ACCOUNT]);
  });

  it('DELETE of an account that is not stored returns 404 and stores no rows', async () => {
    const { router, inner } = await createRouter({ candidateModels: [] });

    const response = await router.request(`/${ACCOUNT}`, { method: 'DELETE' });

    expect(response.status).toBe(404);
    expect(await inner.listProviders({ tenant_id: TENANT })).toEqual([]);
  });
});
