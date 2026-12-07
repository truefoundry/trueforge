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

/** Serves the stored decision model (or 404 when `stored` is false) and records every request. */
function createCatalogWithServer({ stored }: { stored: boolean }) {
  const requests: Recorded[] = [];
  const client = createTrueForgeClient({
    baseUrl: 'https://trueforge.test',
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const method = init?.method ?? 'GET';
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push({ method, path: url.pathname, body });
      if (url.pathname.endsWith('/catalogs/decision-models')) {
        return Response.json({ data: [{ model_id: 'jev', base_url: 'https://jev.example/v1', logo: 'jev.svg' }] });
      }
      if (method === 'GET' && !stored) {
        return Response.json({ error: 'No decision model configured' }, { status: 404 });
      }
      return Response.json({
        data: { model_id: 'jev', base_url: 'https://jev.example/v1', auth: { api_key: REDACTED_KEY } },
      });
    },
  });
  return { catalog: createDecisionModelCatalog(client), requests };
}

describe('decisionModelCatalog mappers', () => {
  it('maps a catalog entry and keeps the optional logo', () => {
    assert.deepEqual(toUiCatalogEntry({ modelId: 'jev', baseUrl: 'https://jev.example/v1', logo: 'jev.svg' }), {
      modelId: 'jev',
      baseUrl: 'https://jev.example/v1',
      logo: 'jev.svg',
    });
    assert.deepEqual(toUiCatalogEntry({ modelId: 'jev', baseUrl: 'https://jev.example/v1' }), {
      modelId: 'jev',
      baseUrl: 'https://jev.example/v1',
    });
  });

  it('maps the configured model without its key', () => {
    const configured = toUiDecisionModel({
      modelId: 'jev',
      baseUrl: 'https://jev.example/v1',
      auth: { apiKey: REDACTED_KEY },
    });

    assert.deepEqual(configured, { modelId: 'jev', baseUrl: 'https://jev.example/v1' });
    assert.equal('auth' in configured, false);
  });

  it('builds the manifest the server stores', () => {
    assert.deepEqual(toHarnessManifest({ modelId: 'jev', baseUrl: 'https://jev.example/v1', apiKey: 'k' }), {
      modelId: 'jev',
      baseUrl: 'https://jev.example/v1',
      auth: { apiKey: 'k' },
    });
  });
});

describe('createDecisionModelCatalog', () => {
  it('lists the catalog presets', async () => {
    const { catalog } = createCatalogWithServer({ stored: false });

    assert.deepEqual(await catalog.getDecisionModelCatalog(), [
      { modelId: 'jev', baseUrl: 'https://jev.example/v1', logo: 'jev.svg' },
    ]);
  });

  it('reads null while nothing is configured', async () => {
    const { catalog } = createCatalogWithServer({ stored: false });

    assert.equal(await catalog.getDecisionModel(), null);
  });

  it('reads the configured model', async () => {
    const { catalog } = createCatalogWithServer({ stored: true });

    assert.deepEqual(await catalog.getDecisionModel(), { modelId: 'jev', baseUrl: 'https://jev.example/v1' });
  });

  it('saves a new model with the typed key', async () => {
    const { catalog, requests } = createCatalogWithServer({ stored: false });

    await catalog.createOrUpdateDecisionModel({
      modelId: 'jev',
      baseUrl: 'https://jev.example/v1',
      apiKey: ' sk-new ',
    });

    assert.deepEqual(
      requests.filter(request => request.method === 'PUT').map(request => request.body),
      [{ model_id: 'jev', base_url: 'https://jev.example/v1', auth: { api_key: 'sk-new' } }],
    );
  });

  it('keeps the stored key by sending back the redacted one when no key is typed', async () => {
    const { catalog, requests } = createCatalogWithServer({ stored: true });

    await catalog.createOrUpdateDecisionModel({ modelId: 'jev', baseUrl: 'https://jev.example/v2' });

    assert.deepEqual(
      requests.filter(request => request.method === 'PUT').map(request => request.body),
      [{ model_id: 'jev', base_url: 'https://jev.example/v2', auth: { api_key: REDACTED_KEY } }],
    );
  });

  it('requires a key when nothing is stored yet', async () => {
    const { catalog, requests } = createCatalogWithServer({ stored: false });

    await assert.rejects(
      catalog.createOrUpdateDecisionModel({ modelId: 'jev', baseUrl: 'https://jev.example/v1' }),
      /API key is required/,
    );
    assert.equal(
      requests.some(request => request.method === 'PUT'),
      false,
    );
  });
});
