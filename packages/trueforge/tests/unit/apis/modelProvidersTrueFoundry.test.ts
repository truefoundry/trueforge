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
import { ListModelProvidersResponseSchema } from '../../../src/schemas/modelProvider';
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
  return {
    name: modelName,
    manifest: { model_types: ['chat'] },
    providerAccount: { name: accountName },
    metadata: modelName === 'claude' ? { canonical_model: 'anthropic/claude-sonnet-5-5' } : {},
  };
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
      configurationStore,
      withTransaction: callback => db.transaction().execute(callback),
      resolveRequestContext: () => requestContext,
    }),
  );
  return { router, configurationStore, inner, agentStore, requestContext, client, store };
}

async function autoRouting(configurationStore: SqliteConfigurationStore) {
  return (await configurationStore.getConfiguration(TENANT))?.manifest.auto_model_routing;
}

function putInit(modelNames: string[]): RequestInit {
  return {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      manifest: [{ type: 'truefoundry', name: ACCOUNT, models: modelNames.map(gatewayModel) }],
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

  it.each([
    ['DELETE of the last model', `/${ACCOUNT}/models/gpt-4`, { method: 'DELETE' }],
    [
      'PUT with an empty list',
      '/',
      { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ manifest: [] }) },
    ],
  ])('%s still drops the removed model from the Auto candidates', async (_label, path, init) => {
    const { router, configurationStore, inner, client } = await createRouter({
      candidateModels: [`${ACCOUNT}/gpt-4`, 'other/model'],
      storedModels: ['gpt-4'],
    });

    const response = await router.request(path, init);

    expect(response.status).toBe(200);
    expect(client.listProviderIntegrations).not.toHaveBeenCalled();
    expect(await inner.listProviders({ tenant_id: TENANT })).toEqual([]);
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

describe('TrueFoundry model provider writes with agents in use', () => {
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

  it('DELETE of an account an agent uses still removes its row', async () => {
    const { router, inner } = await createRouterWithAgentUsing({
      modelName: `${ACCOUNT}/gpt-4`,
      storedModels: ['gpt-4', 'gpt-5'],
    });

    const response = await router.request(`/${ACCOUNT}`, { method: 'DELETE' });

    expect(response.status).toBe(200);
    expect(await inner.listProviders({ tenant_id: TENANT })).toEqual([]);
  });

  it('DELETE of an account that is not stored returns 404 and stores no rows', async () => {
    const { router, inner } = await createRouter({ candidateModels: [] });

    const response = await router.request(`/${ACCOUNT}`, { method: 'DELETE' });

    expect(response.status).toBe(404);
    expect(await inner.listProviders({ tenant_id: TENANT })).toEqual([]);
  });
});

describe('TrueFoundry model provider responses and gateway calls', () => {
  const claude = { name: 'claude', model_id: `${OTHER_ACCOUNT}/claude`, properties: {} };
  const claudeProvider = { type: 'truefoundry', name: OTHER_ACCOUNT, models: [claude] };

  function jsonInit(method: 'POST' | 'PUT', manifest: unknown): RequestInit {
    return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ manifest }) };
  }

  it('PUT saves several accounts with one gateway fetch and returns them in full', async () => {
    const { router, client } = await createRouter({
      candidateModels: [`${OTHER_ACCOUNT}/claude`],
      storedModels: ['gpt-4'],
    });

    const response = await router.request(
      '/',
      jsonInit('PUT', [{ type: 'truefoundry', name: ACCOUNT, models: [gatewayModel('gpt-5')] }, claudeProvider]),
    );

    expect(response.status).toBe(200);
    const saved = await response.json();
    expect(saved).toMatchObject({
      data: [
        {
          name: OTHER_ACCOUNT,
          manifest: {
            base_url: 'https://gateway.example',
            models: [
              {
                name: 'claude',
                canonical_model: 'anthropic/claude-sonnet-5-5',
                properties: { auto_routing: { supported: true, enabled: true } },
              },
            ],
          },
        },
        { name: ACCOUNT, manifest: { models: [{ name: 'gpt-5' }] } },
      ],
    });
    expect(client.listProviderIntegrations).toHaveBeenCalledTimes(1);
    expect(await (await router.request('/')).json()).toEqual(saved);
  });

  it('PUT with a model the caller cannot access changes nothing', async () => {
    const { router, inner, configurationStore } = await createRouter({
      candidateModels: [`${ACCOUNT}/gpt-4`],
      storedModels: ['gpt-4'],
    });

    const response = await router.request(
      '/',
      jsonInit('PUT', [claudeProvider, { type: 'truefoundry', name: 'nope', models: [gatewayModel('x')] }]),
    );

    expect(response.status).toBe(400);
    expect((await inner.listProviders({ tenant_id: TENANT })).map(row => row.name)).toEqual([ACCOUNT]);
    expect((await autoRouting(configurationStore))?.candidate_models).toEqual([`${ACCOUNT}/gpt-4`]);
  });

  it.each(['POST', 'PUT'] as const)('%s rejects any other provider type before calling the gateway', async method => {
    const { router, client, inner } = await createRouter({ candidateModels: [] });
    const openai = { type: 'openai', auth: { api_key: 'sk' }, models: [gatewayModel('gpt-4')] };

    const response = await router.request('/', jsonInit(method, method === 'PUT' ? [claudeProvider, openai] : openai));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { message: 'Only truefoundry model providers can be configured in TrueFoundry mode.' },
    });
    expect(client.listProviderIntegrations).not.toHaveBeenCalled();
    expect(await inner.listProviders({ tenant_id: TENANT })).toEqual([]);
  });

  it('POST adds one account with one gateway fetch', async () => {
    const { router, client, inner } = await createRouter({ candidateModels: [], storedModels: ['gpt-4'] });

    const response = await router.request('/', jsonInit('POST', claudeProvider));

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      data: { name: OTHER_ACCOUNT, manifest: { models: [{ canonical_model: 'anthropic/claude-sonnet-5-5' }] } },
    });
    expect(client.listProviderIntegrations).toHaveBeenCalledTimes(1);
    expect(await inner.listProviders({ tenant_id: TENANT })).toHaveLength(2);
  });

  it('listing asks the gateway only for the selected accounts', async () => {
    const { router, client } = await createRouter({ candidateModels: [], storedModels: ['gpt-4'] });

    expect((await router.request('/')).status).toBe(200);
    expect(client.listProviderIntegrations).toHaveBeenCalledWith({
      accessToken: 'caller-token',
      filter: { provider_account_names: [ACCOUNT] },
    });
  });

  it('listing reads the full gateway when too many accounts are selected to name them', async () => {
    const { router, client, inner } = await createRouter({ candidateModels: [] });
    for (let index = 0; index < 51; index++) {
      const name = `account-${index}`;
      await inner.upsertProvider({
        tenant_id: TENANT,
        name,
        manifest: { type: 'truefoundry', name, models: [gatewayModel('gpt-4')] },
      });
    }

    expect((await router.request('/')).status).toBe(200);
    expect(client.listProviderIntegrations).toHaveBeenCalledWith({ accessToken: 'caller-token' });
  });

  it('saving reads the full gateway, so unselected accounts leave Auto', async () => {
    const { router, client } = await createRouter({ candidateModels: [], storedModels: ['gpt-4'] });

    expect((await router.request('/', putInit(['gpt-4']))).status).toBe(200);
    expect(client.listProviderIntegrations).toHaveBeenCalledWith({ accessToken: 'caller-token' });
  });

  it('marks only the models the gateway dropped as unavailable', async () => {
    const { router } = await createRouter({ candidateModels: [], storedModels: ['gpt-4', UNAVAILABLE_MODEL] });

    expect(await (await router.request('/')).json()).toMatchObject({
      data: [
        {
          manifest: {
            models: [
              { name: 'gpt-4', warning: expect.any(String) },
              {
                name: UNAVAILABLE_MODEL,
                model_id: `${ACCOUNT}/${UNAVAILABLE_MODEL}`,
                unavailable: true,
                properties: {
                  auto_routing: {
                    supported: false,
                    unsupported_reason: 'The model is no longer available in TrueFoundry.',
                  },
                },
              },
            ],
          },
        },
      ],
    });
    const body = JSON.stringify(await (await router.request('/')).json());
    expect(body.match(/"unavailable"/g)).toHaveLength(1);
    expect(body.match(/"warning"/g)).toHaveLength(1);
  });

  it('the listed providers can be sent back unchanged', async () => {
    const { router, inner } = await createRouter({ candidateModels: [], storedModels: ['gpt-4', UNAVAILABLE_MODEL] });
    const before = (await inner.listProviders({ tenant_id: TENANT })).map(row => row.manifest);
    const listed = ListModelProvidersResponseSchema.parse(await (await router.request('/')).json());
    expect(listed.data[0]?.manifest).not.toHaveProperty('auth');

    const response = await router.request(
      '/',
      jsonInit(
        'PUT',
        listed.data.map(({ manifest }) => manifest),
      ),
    );

    expect(await response.json()).toEqual(listed);
    expect(response.status).toBe(200);
    expect((await inner.listProviders({ tenant_id: TENANT })).map(row => row.manifest)).toEqual(before);
  });

  it('PUT needs only the account and model names', async () => {
    const { router, inner } = await createRouter({ candidateModels: [] });
    const manifest = [{ type: 'truefoundry', name: OTHER_ACCOUNT, models: [{ name: 'claude' }] }];

    expect((await router.request('/', jsonInit('PUT', manifest))).status).toBe(200);
    const [row] = await inner.listProviders({ tenant_id: TENANT });
    expect(row?.manifest.models).toEqual([claude]);
  });

  it('a catalog model can be sent back as it was read', async () => {
    const { router, store, inner } = await createRouter({ candidateModels: [] });
    const [first] = await store.listGatewayCatalog({ tenant_id: TENANT });
    expect(first?.models[0]?.properties.auto_routing).toEqual({ supported: true, categories: expect.any(Array) });

    expect((await router.request('/', jsonInit('PUT', [first]))).status).toBe(200);
    const [row] = await inner.listProviders({ tenant_id: TENANT });
    expect(row?.manifest.models).toEqual([claude]);
  });

  it('deleting a model or an account never calls the gateway', async () => {
    const { router, client, inner, configurationStore } = await createRouter({
      candidateModels: [`${ACCOUNT}/gpt-4`, `${ACCOUNT}/${UNAVAILABLE_MODEL}`, 'other/model'],
      storedModels: ['gpt-4', UNAVAILABLE_MODEL],
    });

    const model = await router.request(`/${ACCOUNT}/models/${UNAVAILABLE_MODEL}`, { method: 'DELETE' });
    expect(model.status).toBe(200);
    expect((await inner.listProviders({ tenant_id: TENANT }))[0]?.manifest.models.map(({ name }) => name)).toEqual([
      'gpt-4',
    ]);
    expect((await autoRouting(configurationStore))?.candidate_models).toEqual([`${ACCOUNT}/gpt-4`, 'other/model']);

    expect((await router.request(`/${ACCOUNT}`, { method: 'DELETE' })).status).toBe(200);
    expect(client.listProviderIntegrations).not.toHaveBeenCalled();
    expect(client.listGatewayInstallations).not.toHaveBeenCalled();
  });
});
