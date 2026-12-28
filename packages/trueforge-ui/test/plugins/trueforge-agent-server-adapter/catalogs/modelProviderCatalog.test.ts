import { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import {
  createModelProviderCatalog,
  toHarnessModelEntry,
  toHarnessModelProvider,
  toUiCatalogModelProviderEntry,
  toUiModelEntry,
  toUiModelProvider,
} from '@/plugins/trueforge-agent-server-adapter/catalogs/modelProviderCatalog.js';

const autoRouting = { supported: false as const, unsupportedReason: 'The model has no canonical model mapping.' };

describe('modelProviderCatalog mappers', () => {
  it('round-trips harness model entries through the UI shape', () => {
    const harness = {
      modelId: 'gpt-5.6-sol',
      name: 'gpt-5-6-sol',
      properties: {
        autoRouting,
        contextLength: 400000,
        maxOutputTokens: 32768,
        reasoningEfforts: ['low', 'medium', 'high'] as TrueForgeApi.ReasoningEffort[],
      },
    };

    assert.deepEqual(toUiModelEntry(harness), {
      id: 'gpt-5.6-sol',
      name: 'gpt-5-6-sol',
      properties: harness.properties,
    });
    assert.deepEqual(toHarnessModelEntry(toUiModelEntry(harness)), harness);
  });

  // The PUT replaces the whole manifest, so a dropped canonicalModel would silently disable Auto for the model.
  it('round-trips canonicalModel and omits it when absent', () => {
    const harness = {
      modelId: 'gpt-5.4-mini',
      name: 'gpt-5-4-mini',
      canonicalModel: 'openai/gpt-5-4-mini',
      properties: { autoRouting },
    };

    assert.deepEqual(toUiModelEntry(harness), {
      id: 'gpt-5.4-mini',
      name: 'gpt-5-4-mini',
      canonicalModel: 'openai/gpt-5-4-mini',
      properties: { autoRouting },
    });
    assert.deepEqual(toHarnessModelEntry(toUiModelEntry(harness)), harness);
    assert.equal('canonicalModel' in toHarnessModelEntry({ id: 'llama3', name: 'llama3' }), false);
  });

  it('uses empty properties when the UI custom form omits them', () => {
    assert.deepEqual(toHarnessModelEntry({ id: 'llama3', name: 'llama3' }), {
      modelId: 'llama3',
      name: 'llama3',
      properties: {},
    });
  });

  it('names a well-known provider after its type and strips auth from the list card', () => {
    const harness = {
      type: 'openai' as const,
      auth: { apiKey: 'sk-secret' },
      models: [
        {
          modelId: 'gpt-5.6-sol',
          name: 'gpt-5-6-sol',
          properties: { autoRouting, contextLength: 400000, maxOutputTokens: 32768 },
        },
      ],
    };

    assert.deepEqual(toUiModelProvider({ name: 'openai', manifest: harness }), {
      id: 'openai',
      type: 'openai',
      name: 'openai',
      models: [
        {
          id: 'gpt-5.6-sol',
          name: 'gpt-5-6-sol',
          properties: { autoRouting, contextLength: 400000, maxOutputTokens: 32768 },
        },
      ],
    });
  });

  // The stored name is the UI id, so getting this wrong points edits at the wrong row.
  it('keeps a custom provider under the name it was given', () => {
    assert.deepEqual(
      toUiModelProvider({
        name: 'local-llama',
        manifest: {
          type: 'custom' as const,
          name: 'local-llama',
          baseUrl: 'http://127.0.0.1:11434/v1',
          auth: { apiKey: 'sk-local' },
          models: [{ modelId: 'llama3', name: 'llama3', properties: { autoRouting } }],
        },
      }),
      {
        id: 'local-llama',
        type: 'custom',
        name: 'local-llama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: [{ id: 'llama3', name: 'llama3', properties: { autoRouting } }],
      },
    );
  });

  it('maps unavailable models from a TrueFoundry list row and never writes available back', () => {
    const listed = toUiModelProvider({
      name: 'acct',
      manifest: {
        type: 'truefoundry',
        name: 'acct',
        models: [
          { modelId: 'haiku', name: 'haiku', properties: { autoRouting }, unavailable: true },
          { modelId: 'opus', name: 'opus', properties: { autoRouting } },
        ],
      },
    });
    assert.deepEqual(
      listed.models.map(model => model.available),
      [false, undefined],
    );
    assert.equal('available' in toHarnessModelEntry({ id: 'haiku', name: 'haiku', available: false }), false);
  });

  it('maps catalog presets and names them after their type', () => {
    assert.deepEqual(
      toUiCatalogModelProviderEntry({
        type: 'anthropic',
        models: [
          {
            modelId: 'claude-sonnet-4-6',
            name: 'claude-sonnet-4-6',
            properties: { autoRouting, contextLength: 200000, maxOutputTokens: 32768 },
          },
        ],
      }),
      {
        type: 'anthropic',
        name: 'anthropic',
        models: [
          {
            id: 'claude-sonnet-4-6',
            name: 'claude-sonnet-4-6',
            properties: { autoRouting, contextLength: 200000, maxOutputTokens: 32768 },
          },
        ],
      },
    );
  });

  it('builds discriminated harness upsert bodies from UI create/update requests', () => {
    assert.deepEqual(
      toHarnessModelProvider({
        type: 'openai',
        name: 'openai',
        apiKey: 'sk-test',
        models: [
          {
            id: 'gpt-5.6-sol',
            name: 'gpt-5-6-sol',
            properties: { contextLength: 400000, maxOutputTokens: 32768 },
          },
        ],
      }),
      // No name: a well-known provider is named after its type by the API.
      {
        type: 'openai',
        auth: { apiKey: 'sk-test' },
        models: [
          {
            modelId: 'gpt-5.6-sol',
            name: 'gpt-5-6-sol',
            properties: { contextLength: 400000, maxOutputTokens: 32768 },
          },
        ],
      },
    );

    assert.deepEqual(
      toHarnessModelProvider({
        type: 'custom',
        name: 'local-llama',
        apiKey: 'sk-local',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: [{ id: 'llama3', name: 'llama3' }],
      }),
      {
        type: 'custom',
        name: 'local-llama',
        auth: { apiKey: 'sk-local' },
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: [
          {
            modelId: 'llama3',
            name: 'llama3',
            properties: {},
          },
        ],
      },
    );

    assert.deepEqual(
      toHarnessModelProvider({
        type: 'custom',
        name: 'local-llama',
        apiKey: '',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: [{ id: 'llama3', name: 'llama3' }],
      }),
      {
        type: 'custom',
        name: 'local-llama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: [
          {
            modelId: 'llama3',
            name: 'llama3',
            properties: {},
          },
        ],
      },
    );
  });

  it('rejects custom providers without a base URL', () => {
    assert.throws(
      () =>
        toHarnessModelProvider({
          type: 'custom',
          name: 'broken',
          apiKey: 'sk',
          models: [{ id: 'm', name: 'm' }],
        }),
      /base URL/i,
    );
  });

  // Catalog presets are copied straight into this form, so a type the API accepts but this mapper
  // does not is a preset the user cannot save.
  it('builds a body for every provider type the API accepts', () => {
    const types = [...Object.values(TrueForgeApi.CatalogWellKnownModelProviderType), 'custom'];
    for (const type of types) {
      const body = toHarnessModelProvider({
        type,
        name: type,
        apiKey: 'sk',
        baseUrl: 'https://example.com/v1',
        models: [{ id: 'm', name: 'm' }],
      });
      assert.equal(body.type, type);
    }
  });
});

describe('createModelProviderCatalog writes', () => {
  const wireModel = (name: string) => ({
    model_id: name,
    name,
    properties: { auto_routing: { supported: true, enabled: false, categories: ['basic'] } },
  });
  const stored = [
    {
      name: 'openai',
      manifest: {
        type: 'openai',
        base_url: 'https://api.openai.com/v1',
        auth: { api_key: 'redacted-openai' },
        models: [wireModel('gpt')],
      },
    },
    {
      name: 'local',
      manifest: {
        type: 'custom',
        name: 'local',
        base_url: 'http://localhost/v1',
        auth: { api_key: 'redacted-local' },
        models: [wireModel('llama')],
      },
    },
  ];

  function setup(data: { name: string; manifest: object }[] = stored) {
    const requests: { method: string; path: string; body: unknown }[] = [];
    const client = new TrueForge({
      baseUrl: 'http://trueforge.test',
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const text = await request.text();
        requests.push({
          method: request.method,
          path: new URL(request.url).pathname,
          body: text === '' ? undefined : JSON.parse(text),
        });
        return Response.json(request.method === 'DELETE' ? {} : { data });
      },
    });
    return { catalog: createModelProviderCatalog(client), requests };
  }

  it('updates one provider by sending the complete list, keeping the stored key when the key is blank', async () => {
    const { catalog, requests } = setup();

    const saved = await catalog.updateModelProvider({
      id: 'local',
      type: 'custom',
      name: 'local',
      baseUrl: 'http://localhost/v1',
      apiKey: '',
      models: [{ id: 'llama-2', name: 'llama-2' }],
    });

    assert.equal(saved.id, 'local');
    assert.deepEqual(
      requests.map(request => request.method),
      ['GET', 'PUT'],
    );
    assert.deepEqual(requests[1]?.body, {
      manifest: [
        stored[0]?.manifest,
        {
          type: 'custom',
          name: 'local',
          base_url: 'http://localhost/v1',
          auth: { api_key: 'redacted-local' },
          models: [{ model_id: 'llama-2', name: 'llama-2', properties: {} }],
        },
      ],
    });
  });

  it('updates one TrueFoundry account while another is configured', async () => {
    const account = (name: string) => ({
      name,
      manifest: {
        type: 'truefoundry',
        name,
        base_url: 'https://gateway.example',
        models: [{ ...wireModel('m'), model_id: `${name}/m` }],
      },
    });
    const { catalog, requests } = setup([account('a'), account('b')]);

    await catalog.updateModelProvider({
      id: 'a',
      type: 'truefoundry',
      name: 'a',
      apiKey: '',
      models: [{ id: 'a/n', name: 'n' }],
    });

    assert.deepEqual(requests[1]?.body, {
      manifest: [
        { type: 'truefoundry', name: 'a', models: [{ name: 'n' }] },
        { type: 'truefoundry', name: 'b', models: [{ name: 'm' }] },
      ],
    });
  });

  it('replaces the TrueFoundry selection with one PUT', async () => {
    const { catalog, requests } = setup();

    await catalog.replaceModelProviders?.({
      providers: [
        { type: 'truefoundry', name: 'a', apiKey: '', models: [{ id: 'a/m', name: 'm' }] },
        { type: 'truefoundry', name: 'b', apiKey: '', models: [{ id: 'b/n', name: 'n' }] },
      ],
    });

    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0]?.body, {
      manifest: [
        { type: 'truefoundry', name: 'a', models: [{ name: 'm' }] },
        { type: 'truefoundry', name: 'b', models: [{ name: 'n' }] },
      ],
    });
  });

  it('deletes one model through its own endpoint', async () => {
    const { catalog, requests } = setup();
    await catalog.deleteModel?.({ providerId: 'openai', modelName: 'gpt' });
    assert.deepEqual(requests, [
      { method: 'DELETE', path: '/api/v1/settings/model-providers/openai/models/gpt', body: undefined },
    ]);
  });
});
