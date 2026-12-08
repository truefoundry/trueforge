import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import {
  createDecisionModelCatalog,
  toHarnessManifest,
  toUiCatalogEntry,
  toUiDecisionModel,
} from '@/plugins/trueforge-agent-server-adapter/catalogs/decisionModelCatalog.js';
import { createTrueForgeClient } from '@/plugins/trueforge-agent-server-adapter/client.js';

const REDACTED_KEY = 'redacted-key';

type Recorded = { method: string; path: string; body: unknown };
type StoredRow = { name: string; is_default: boolean; model_id: string };

function wireManifest({ name, model_id, base_url }: { name: string; model_id: string; base_url: string }) {
  return { name, type: 'custom', model_id, base_url, auth: { api_key: REDACTED_KEY } };
}

function readPutBody(body: unknown): { name: string; manifest: unknown } {
  if (typeof body === 'object' && body !== null && 'manifest' in body) {
    const { manifest } = body;
    if (typeof manifest === 'object' && manifest !== null && 'name' in manifest && typeof manifest.name === 'string') {
      return { name: manifest.name, manifest };
    }
  }
  throw new Error('Unexpected PUT body');
}

/** Serves the given stored decision models and records every request. A PUT stores nothing: it echoes the row. */
function createCatalogWithServer({ rows }: { rows: StoredRow[] }) {
  const requests: Recorded[] = [];
  const client = createTrueForgeClient({
    baseUrl: 'https://trueforge.test',
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const method = init?.method ?? 'GET';
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push({ method, path: url.pathname, body });
      if (url.pathname.endsWith('/catalogs/decision-models')) {
        return Response.json({
          data: [{ type: 'openai', logo: 'jev.svg', models: [{ model_id: 'jev' }] }, { type: 'custom' }],
        });
      }
      if (method === 'GET') {
        return Response.json({
          data: rows.map(row => ({
            name: row.name,
            is_default: row.is_default,
            manifest: wireManifest({ ...row, base_url: 'https://jev.example/v1' }),
          })),
        });
      }
      if (method === 'DELETE') {
        return Response.json({});
      }
      if (method === 'PATCH') {
        const name = url.pathname.split('/').pop() ?? '';
        return Response.json({
          data: {
            name,
            is_default: true,
            manifest: wireManifest({ name, model_id: 'jev', base_url: 'https://jev.example/v1' }),
          },
        });
      }
      // PUT: the first model in a tenant claims the default; replacing keeps the stored flag.
      const { name, manifest } = readPutBody(body);
      const existing = rows.find(row => row.name === name);
      return Response.json({
        data: { name, is_default: existing === undefined ? rows.length === 0 : existing.is_default, manifest },
      });
    },
  });
  return { catalog: createDecisionModelCatalog(client), requests };
}

const noRows: StoredRow[] = [];
const defaultRow: StoredRow = { name: 'primary', is_default: true, model_id: 'jev' };

describe('decisionModelCatalog mappers', () => {
  it('maps a well-known entry with its preset models and optional logo', () => {
    assert.deepEqual(toUiCatalogEntry({ type: 'openai', logo: 'jev.svg', models: [{ modelId: 'jev' }] }), {
      type: 'openai',
      name: 'openai',
      logo: 'jev.svg',
      models: [{ modelId: 'jev' }],
    });
    assert.deepEqual(toUiCatalogEntry({ type: 'openai', models: [{ modelId: 'jev' }] }), {
      type: 'openai',
      name: 'openai',
      models: [{ modelId: 'jev' }],
    });
  });

  it('maps the custom sentinel without presets', () => {
    assert.deepEqual(toUiCatalogEntry({ type: 'custom' }), { type: 'custom', name: 'custom', models: [] });
  });

  it('maps the configured model with its name and default flag, without its key', () => {
    const configured = toUiDecisionModel({
      name: 'primary',
      isDefault: true,
      manifest: {
        name: 'primary',
        type: 'custom',
        modelId: 'jev',
        baseUrl: 'https://jev.example/v1',
        auth: { apiKey: REDACTED_KEY },
      },
    });

    assert.deepEqual(configured, {
      name: 'primary',
      type: 'custom',
      modelId: 'jev',
      baseUrl: 'https://jev.example/v1',
      isDefault: true,
    });
    assert.equal('auth' in configured, false);
  });

  it('builds an openai manifest, omitting a blank base URL so the server default applies', () => {
    assert.deepEqual(toHarnessManifest({ name: 'default', type: 'openai', modelId: 'jev', baseUrl: '', apiKey: 'k' }), {
      name: 'default',
      type: 'openai',
      modelId: 'jev',
      auth: { apiKey: 'k' },
    });
    assert.deepEqual(
      toHarnessManifest({
        name: 'default',
        type: 'openai',
        modelId: 'jev',
        baseUrl: 'https://proxy.example/v1',
        apiKey: 'k',
      }),
      { name: 'default', type: 'openai', modelId: 'jev', baseUrl: 'https://proxy.example/v1', auth: { apiKey: 'k' } },
    );
  });

  it('builds a custom manifest and requires its base URL', () => {
    assert.deepEqual(
      toHarnessManifest({
        name: 'default',
        type: 'custom',
        modelId: 'jev',
        baseUrl: 'https://jev.example/v1',
        apiKey: 'k',
      }),
      { name: 'default', type: 'custom', modelId: 'jev', baseUrl: 'https://jev.example/v1', auth: { apiKey: 'k' } },
    );
    assert.throws(
      () => toHarnessManifest({ name: 'default', type: 'custom', modelId: 'jev', baseUrl: '', apiKey: 'k' }),
      /base URL is required/,
    );
  });
});

describe('createDecisionModelCatalog', () => {
  const putBodies = (requests: Recorded[]) =>
    requests.filter(request => request.method === 'PUT').map(request => request.body);

  it('lists the catalog presets and the custom sentinel', async () => {
    const { catalog } = createCatalogWithServer({ rows: noRows });

    assert.deepEqual(await catalog.getDecisionModelCatalog(), [
      { type: 'openai', name: 'openai', logo: 'jev.svg', models: [{ modelId: 'jev' }] },
      { type: 'custom', name: 'custom', models: [] },
    ]);
  });

  it('lists every configured model with its default flag', async () => {
    const { catalog } = createCatalogWithServer({
      rows: [{ name: 'experimental', is_default: false, model_id: 'other' }, defaultRow],
    });

    assert.deepEqual(await catalog.listDecisionModels(), [
      { name: 'experimental', type: 'custom', modelId: 'other', baseUrl: 'https://jev.example/v1', isDefault: false },
      { name: 'primary', type: 'custom', modelId: 'jev', baseUrl: 'https://jev.example/v1', isDefault: true },
    ]);
  });

  it('creates with the typed key and never claims or moves the default itself', async () => {
    const { catalog, requests } = createCatalogWithServer({ rows: noRows });

    const created = await catalog.createDecisionModel({
      name: 'primary',
      type: 'custom',
      modelId: 'jev',
      baseUrl: 'https://jev.example/v1',
      apiKey: ' sk-new ',
    });

    assert.deepEqual(
      requests.filter(request => request.method === 'POST').map(request => request.body),
      [
        {
          manifest: {
            name: 'primary',
            type: 'custom',
            model_id: 'jev',
            base_url: 'https://jev.example/v1',
            auth: { api_key: 'sk-new' },
          },
        },
      ],
    );
    assert.equal(created.name, 'primary');
    assert.equal(
      requests.some(request => request.method === 'PATCH'),
      false,
    );
  });

  it('updates by name with the typed key when one is given', async () => {
    const { catalog, requests } = createCatalogWithServer({ rows: [defaultRow] });

    await catalog.updateDecisionModel({
      name: 'primary',
      type: 'custom',
      modelId: 'jev',
      baseUrl: 'https://jev.example/v1',
      apiKey: 'sk-rotated',
    });

    assert.deepEqual(putBodies(requests), [
      {
        manifest: {
          name: 'primary',
          type: 'custom',
          model_id: 'jev',
          base_url: 'https://jev.example/v1',
          auth: { api_key: 'sk-rotated' },
        },
      },
    ]);
  });

  it('keeps the stored key on update when none is typed', async () => {
    const { catalog, requests } = createCatalogWithServer({ rows: [defaultRow] });

    await catalog.updateDecisionModel({
      name: 'primary',
      type: 'custom',
      modelId: 'jev',
      baseUrl: 'https://jev.example/v2',
    });

    assert.deepEqual(putBodies(requests), [
      {
        manifest: {
          name: 'primary',
          type: 'custom',
          model_id: 'jev',
          base_url: 'https://jev.example/v2',
          auth: { api_key: REDACTED_KEY },
        },
      },
    ]);
  });

  it('refuses to update a model that has no stored key to keep', async () => {
    const { catalog, requests } = createCatalogWithServer({ rows: noRows });

    await assert.rejects(
      catalog.updateDecisionModel({
        name: 'primary',
        type: 'custom',
        modelId: 'jev',
        baseUrl: 'https://jev.example/v1',
      }),
      /API key is required/,
    );
    assert.equal(putBodies(requests).length, 0);
  });

  it('makes a model the default with a PATCH', async () => {
    const { catalog, requests } = createCatalogWithServer({ rows: [defaultRow] });

    const saved = await catalog.setDefaultDecisionModel({ name: 'experimental' });

    assert.equal(saved.isDefault, true);
    assert.deepEqual(
      requests.filter(request => request.method === 'PATCH').map(request => [request.path, request.body]),
      [['/api/v1/settings/decision-models/experimental', { is_default: true }]],
    );
  });

  it('deletes a non-default model by name', async () => {
    const { catalog, requests } = createCatalogWithServer({
      rows: [defaultRow, { name: 'experimental', is_default: false, model_id: 'other' }],
    });

    await catalog.deleteDecisionModel({ name: 'experimental' });

    assert.deepEqual(
      requests.filter(request => request.method !== 'GET').map(request => [request.method, request.path]),
      [['DELETE', '/api/v1/settings/decision-models/experimental']],
    );
  });

  it('clears the default flag before deleting the only decision model', async () => {
    const { catalog, requests } = createCatalogWithServer({ rows: [defaultRow] });

    await catalog.deleteDecisionModel({ name: 'primary' });

    assert.deepEqual(
      requests.filter(request => request.method !== 'GET').map(request => [request.method, request.path, request.body]),
      [
        ['PATCH', '/api/v1/settings/decision-models/primary', { is_default: false }],
        ['DELETE', '/api/v1/settings/decision-models/primary', undefined],
      ],
    );
  });

  it('refuses to delete the default while other decision models remain', async () => {
    const { catalog, requests } = createCatalogWithServer({
      rows: [defaultRow, { name: 'experimental', is_default: false, model_id: 'other' }],
    });

    await assert.rejects(catalog.deleteDecisionModel({ name: 'primary' }), /another decision model the default/);
    assert.equal(
      requests.some(request => request.method !== 'GET'),
      false,
    );
  });
});
