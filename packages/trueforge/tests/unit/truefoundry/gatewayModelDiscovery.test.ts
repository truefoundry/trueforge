import {
  discoverGatewayModels,
  GatewayModelDiscoveryError,
  gatewayModelName,
  toConfiguredModels,
} from '../../../src/truefoundry/gatewayModelDiscovery';

/** Shape of the TrueFoundry AI gateway's GET /models. */
const gatewayBody = {
  object: 'list',
  data: [
    { id: 'tfy-managed/gpt-6.2-sol', object: 'model', model_types: ['chat'], status: 'active' },
    { id: 'tfy-managed/claude-haiku-5-5', object: 'model', model_types: ['chat'], status: 'active' },
    { id: 'tfy-managed/text-embedding-4', object: 'model', model_types: ['embedding'], status: 'active' },
    { id: 'tfy-managed/glm-5.3', object: 'model', model_types: ['chat'], status: 'preview' },
    { id: 'my-openai/claude-haiku-5-5', object: 'model', model_types: ['chat'] },
    { id: 'byo/Llama_4.1-70B', object: 'model' },
    { id: 'acct/4o-mini', object: 'model', model_types: ['chat'], status: 'active' },
  ],
};

describe('gatewayModelName', () => {
  it('turns a gateway model name into a hyphen-only resource name', () => {
    expect(gatewayModelName('gpt-6.2-sol')).toBe('gpt-6-2-sol');
    expect(gatewayModelName('Llama_4.1-70B')).toBe('llama-4-1-70b');
    expect(gatewayModelName('tfy-managed/gpt-6.2-sol')).toBe('tfy-managed-gpt-6-2-sol');
  });

  it('caps the length at 64', () => {
    expect(gatewayModelName(`m${'x'.repeat(80)}`)).toHaveLength(64);
  });

  it('returns undefined when the result is not a valid name', () => {
    expect(gatewayModelName('4o-mini')).toBeUndefined();
    expect(gatewayModelName('a')).toBeUndefined();
  });
});

describe('toConfiguredModels', () => {
  it('keeps active chat models, with the gateway id as model_id and no guessed properties', () => {
    expect(toConfiguredModels(gatewayBody)).toEqual([
      { model_id: 'tfy-managed/gpt-6.2-sol', name: 'gpt-6-2-sol', properties: {} },
      { model_id: 'tfy-managed/claude-haiku-5-5', name: 'claude-haiku-5-5', properties: {} },
      // Same model name under a second account: named from the whole id.
      { model_id: 'my-openai/claude-haiku-5-5', name: 'my-openai-claude-haiku-5-5', properties: {} },
      // No model_types and no status: kept.
      { model_id: 'byo/Llama_4.1-70B', name: 'llama-4-1-70b', properties: {} },
      // Model name is not a valid name on its own: named from the whole id.
      { model_id: 'acct/4o-mini', name: 'acct-4o-mini', properties: {} },
    ]);
  });

  it('rejects a body without a data list', () => {
    expect(() => toConfiguredModels({ models: [] })).toThrow(GatewayModelDiscoveryError);
  });
});

describe('discoverGatewayModels', () => {
  it('calls GET {base_url}/models with the bearer key', async () => {
    const fetchImpl = jest.fn(() => Promise.resolve(Response.json(gatewayBody)));
    const models = await discoverGatewayModels({
      baseUrl: 'https://tenant.truefoundry.example.com/api/llm/',
      apiKey: 'tfy-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(models.map(model => model.name)).toContain('gpt-6-2-sol');
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://tenant.truefoundry.example.com/api/llm/models',
      expect.objectContaining({ headers: { authorization: 'Bearer tfy-key' }, redirect: 'error' }),
    );
  });

  it('reports HTTP errors, network errors and bodies that are not a model list', async () => {
    const call = (fetchImpl: () => Promise<Response>) =>
      discoverGatewayModels({
        baseUrl: 'https://tenant.truefoundry.example.com/api/llm',
        apiKey: 'tfy-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
    await expect(call(() => Promise.resolve(new Response('no', { status: 401 })))).rejects.toThrow(
      'Could not list models from https://tenant.truefoundry.example.com/api/llm/models: HTTP 401',
    );
    await expect(call(() => Promise.reject(new TypeError('fetch failed')))).rejects.toThrow(GatewayModelDiscoveryError);
    await expect(call(() => Promise.resolve(Response.json({ error: 'x' })))).rejects.toThrow('no "data" list');
  });
});
