import type {
  AgentMetadata,
  DecisionModel,
  DecisionModelCreateParams,
  LLMRequestOptions,
} from '@truefoundry/trueforge-core/core';
import configuration, { parseTrueFoundryModelRouting } from '../../../src/config';
import type { ResolveModelRouting } from '../../../src/runtime/modelRouting';
import { createTrueFoundryModelRouting, withDecisionCallMetadata } from '../../../src/truefoundry/decisionModel';
import type { TrueFoundryServiceFoundryServerClient } from '../../../src/truefoundry/TrueFoundryServiceFoundryServerClient';

const mockOpenAiConfigs: Array<{ baseURL?: string }> = [];

jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation((config: { baseURL?: string }) => {
    mockOpenAiConfigs.push(config);
    return { decisions: { create: jest.fn() } };
  }),
}));

const API_KEY = 'decision-key';
const routing = parseTrueFoundryModelRouting(
  JSON.stringify({
    decision_model: { name: 'typesafe/jev-1.13.0', api_key: API_KEY },
    tenants: { acme: { enabled: 'on' } },
  }),
);

function clientWith(overrides: Record<string, unknown>): TrueFoundryServiceFoundryServerClient {
  return {
    listProviderIntegrations: jest.fn().mockResolvedValue([
      {
        name: 'jev-1.13.0',
        manifest: { model_types: ['decision'] },
        providerAccount: { name: 'typesafe' },
        metadata: { limits: { context_window: 32000 } },
      },
    ]),
    listGatewayInstallations: jest
      .fn()
      .mockResolvedValue([{ isDefault: true, manifest: { url: 'https://gateway.example' } }]),
    ...overrides,
  } as unknown as TrueFoundryServiceFoundryServerClient;
}

async function decisionModelFor({
  resolve,
  tenantId,
}: {
  resolve: ResolveModelRouting;
  tenantId: string;
}): Promise<DecisionModel> {
  const resolution = await resolve(tenantId);
  if (resolution.status !== 'available') {
    throw new Error(`Expected routing for ${tenantId}, got ${resolution.reason}`);
  }
  return resolution.routing.decisionModelForTurn({ sessionId: 'sess-1', turnId: 'turn-1', requestHeaders: {} });
}

describe('createTrueFoundryModelRouting', () => {
  const keys = ['STANDALONE', 'TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL', 'TRUEFOUNDRY_MODEL_ROUTING'] as const;
  const previous = new Map(keys.map(key => [key, Reflect.get(configuration, key)]));

  beforeEach(() => {
    mockOpenAiConfigs.length = 0;
    Reflect.set(configuration, 'STANDALONE', false);
    Reflect.set(configuration, 'TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL', 'http://sfy.example');
    Reflect.set(configuration, 'TRUEFOUNDRY_MODEL_ROUTING', routing);
  });

  afterEach(() => {
    for (const [key, value] of previous) {
      Reflect.set(configuration, key, value);
    }
  });

  it('is not enabled when model routing is not configured', async () => {
    Reflect.set(configuration, 'TRUEFOUNDRY_MODEL_ROUTING', undefined);
    const client = clientWith({});

    const resolve = await createTrueFoundryModelRouting({ client });

    await expect(resolve('acme')).resolves.toEqual({ status: 'unavailable', reason: 'not_enabled' });
    expect(client.listProviderIntegrations).not.toHaveBeenCalled();
    expect(client.listGatewayInstallations).not.toHaveBeenCalled();
  });

  it('fails at startup when the key is rejected, keeping the cause', async () => {
    const rejection = new Error('unauthorized');
    const client = clientWith({ listProviderIntegrations: jest.fn().mockRejectedValue(rejection) });

    const failure: unknown = await createTrueFoundryModelRouting({ client }).catch((error: unknown) => error);

    expect(failure).toEqual(expect.objectContaining({ message: expect.stringContaining('typesafe/jev-1.13.0') }));
    expect(failure).toHaveProperty('cause', rejection);
  });

  it('fails at startup when the named model is not available to the key', async () => {
    const client = clientWith({ listProviderIntegrations: jest.fn().mockResolvedValue([]) });

    await expect(createTrueFoundryModelRouting({ client })).rejects.toThrow('typesafe/jev-1.13.0');
  });

  it('loads the decision model once, with the key', async () => {
    const client = clientWith({});

    const resolve = await createTrueFoundryModelRouting({ client });
    const decisionModel = await decisionModelFor({ resolve, tenantId: 'acme' });

    expect(client.listProviderIntegrations).toHaveBeenCalledWith({
      accessToken: API_KEY,
      filter: { provider_account_name: 'typesafe', name: 'jev-1.13.0' },
    });
    expect(client.listGatewayInstallations).toHaveBeenCalledWith(API_KEY);
    expect(decisionModel.properties).toEqual({ contextLength: 32000 });
    expect(mockOpenAiConfigs.at(-1)?.baseURL).toBe('https://gateway.example');
  });

  it('is available only for tenants the env enables', async () => {
    const resolve = await createTrueFoundryModelRouting({ client: clientWith({}) });

    await expect(resolve('acme')).resolves.toMatchObject({ status: 'available' });
    await expect(resolve('other')).resolves.toEqual({ status: 'unavailable', reason: 'not_enabled' });
  });

  it('uses decision_model.base_url and does not look up the gateway', async () => {
    const endpoint = 'https://llm.internal.example/v1';
    Reflect.set(
      configuration,
      'TRUEFOUNDRY_MODEL_ROUTING',
      parseTrueFoundryModelRouting(
        JSON.stringify({
          decision_model: { name: 'typesafe/jev-1.13.0', api_key: API_KEY, base_url: endpoint },
          tenants: { acme: { enabled: 'on' } },
        }),
      ),
    );
    const client = clientWith({});

    const resolve = await createTrueFoundryModelRouting({ client });
    const decisionModel = await decisionModelFor({ resolve, tenantId: 'acme' });

    expect(client.listProviderIntegrations).not.toHaveBeenCalled();
    expect(client.listGatewayInstallations).not.toHaveBeenCalled();
    expect(decisionModel.properties).toEqual({ contextLength: undefined });
    expect(mockOpenAiConfigs.at(-1)?.baseURL).toBe(endpoint);
  });
});

function recordingDecisionModel(seen: Array<LLMRequestOptions | undefined>): DecisionModel {
  return {
    properties: { contextLength: 1000 },
    client: {
      create: (_body, options) => {
        seen.push(options);
        return Promise.resolve({
          model: 'jev',
          answers: [],
          usage: {
            input_tokens: 0,
            input_tokens_details: { cache_write_tokens: 0, cached_tokens: 0 },
            output_tokens: 0,
            output_tokens_details: { reasoning_tokens: 0 },
            total_tokens: 0,
          },
        });
      },
    },
  };
}

describe('withDecisionCallMetadata', () => {
  const body: DecisionModelCreateParams = { input: 'task', questions: [] };
  const metadata: AgentMetadata = {
    'tfg.thread_id': 'main',
    'tfg.usage_reason': 'auto_selection',
    'tfg.model_type': 'fixed',
  };

  it('keeps the tags the router set and adds server ids', async () => {
    const seen: Array<LLMRequestOptions | undefined> = [];
    const bound = withDecisionCallMetadata({
      decisionModel: recordingDecisionModel(seen),
      logBodies: true,
      turnMetadata: {
        sessionId: 'sess-1',
        turnId: 'turn-1',
        agent: { id: 'agent-1', name: 'my-agent' },
        requestHeaders: { 'x-tfy-metadata': JSON.stringify({ env: 'prod' }) },
      },
    });

    await bound.client.create(body, { metadata });

    expect(seen).toEqual([
      {
        metadata: {
          ...metadata,
          'tfg.session_id': 'sess-1',
          'tfg.turn_id': 'turn-1',
          'tfg.agent_id': 'agent-1',
        },
      },
    ]);
  });

  it('forwards only the allowlisted tags', async () => {
    const seen: Array<LLMRequestOptions | undefined> = [];
    const bound = withDecisionCallMetadata({
      decisionModel: recordingDecisionModel(seen),
      logBodies: true,
      turnMetadata: { sessionId: 'sess-1', turnId: 'turn-1' },
    });

    await bound.client.create(body, {
      metadata: { ...metadata, 'tfg.agent_id': 'spoofed', 'tfg.agent_name': 'my-agent', env: 'prod' },
    });

    // The call's own agent id is dropped too: only the server's id counts, and this session has none.
    expect(seen[0]?.metadata).toEqual({ ...metadata, 'tfg.session_id': 'sess-1', 'tfg.turn_id': 'turn-1' });
  });

  it('leaves out the model type when the call has none', async () => {
    const seen: Array<LLMRequestOptions | undefined> = [];
    const bound = withDecisionCallMetadata({
      decisionModel: recordingDecisionModel(seen),
      logBodies: true,
      turnMetadata: { sessionId: 'sess-1', turnId: 'turn-1' },
    });

    await bound.client.create(body, {
      metadata: { 'tfg.thread_id': 'main', 'tfg.usage_reason': 'auto_selection' },
    });

    expect(seen[0]?.metadata).not.toHaveProperty('tfg.model_type');
  });

  it('does not let the call override the server ids', async () => {
    const seen: Array<LLMRequestOptions | undefined> = [];
    const bound = withDecisionCallMetadata({
      decisionModel: recordingDecisionModel(seen),
      logBodies: true,
      turnMetadata: { sessionId: 'sess-1', turnId: 'turn-1' },
    });

    await bound.client.create(body, {
      metadata: { ...metadata, 'tfg.session_id': 'spoofed', 'tfg.turn_id': 'spoofed' },
    });

    expect(seen[0]?.metadata).toMatchObject({ 'tfg.session_id': 'sess-1', 'tfg.turn_id': 'turn-1' });
  });

  it('omits agent_id when the session has no saved agent', async () => {
    const seen: Array<LLMRequestOptions | undefined> = [];
    const bound = withDecisionCallMetadata({
      decisionModel: recordingDecisionModel(seen),
      logBodies: true,
      turnMetadata: { sessionId: 'sess-1', turnId: 'turn-1' },
    });

    await bound.client.create(body, { metadata });

    expect(seen[0]?.metadata).not.toHaveProperty('tfg.agent_id');
  });

  it('rejects a call that carries no metadata', () => {
    const bound = withDecisionCallMetadata({
      decisionModel: recordingDecisionModel([]),
      logBodies: true,
      turnMetadata: { sessionId: 'sess-1', turnId: 'turn-1' },
    });

    expect(() => bound.client.create(body)).toThrow('classifier call without metadata');
  });

  it('tells the gateway to drop bodies unless this tenant stores them', async () => {
    const seen: Array<LLMRequestOptions | undefined> = [];
    const bound = withDecisionCallMetadata({
      decisionModel: recordingDecisionModel(seen),
      logBodies: false,
      turnMetadata: { sessionId: 'sess-1', turnId: 'turn-1' },
    });

    await bound.client.create(body, { metadata, headers: { 'x-request-id': 'req-1' } });

    expect(seen).toEqual([
      {
        headers: { 'x-request-id': 'req-1', 'x-tfy-logging-config': '{"enabled":false}' },
        metadata: { ...metadata, 'tfg.session_id': 'sess-1', 'tfg.turn_id': 'turn-1' },
      },
    ]);
  });
});
