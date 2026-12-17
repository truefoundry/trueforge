import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { createTrueForgeClient } from '@/plugins/trueforge-agent-server-adapter/client.js';
import { createConfigurationServer } from '@/plugins/trueforge-agent-server-adapter/configurationServer.js';

const manifest = (names: string[]) => ({
  web_search: { enabled: true },
  memory: { enabled: false },
  models: { names, auto_routing: { enabled: true, candidate_models: ['acct/haiku', 'acct/sonnet', 'acct/opus'] } },
});

/** A configuration endpoint that records PATCH bodies and answers with the given manifest. */
function createServer({ names }: { names: string[] }) {
  const patches: unknown[] = [];
  const client = createTrueForgeClient({
    baseUrl: 'https://trueforge.test',
    fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      if (request.method === 'PATCH') patches.push(await request.json());
      return Response.json({ data: { manifest: manifest(names) } });
    },
  });
  return { server: createConfigurationServer(client), patches };
}

describe('configurationServer', () => {
  it('reads the allowed model names and the Auto routing settings from the manifest', async () => {
    const { server } = createServer({ names: ['acct/haiku', 'acct/sonnet'] });

    assert.deepEqual(await server.getConfiguration(), {
      webSearch: { enabled: true },
      memory: { enabled: false },
      autoModelRouting: { enabled: true, candidateModels: ['acct/haiku', 'acct/sonnet', 'acct/opus'] },
      allowedModels: ['acct/haiku', 'acct/sonnet'],
    });
  });

  it('sends the allowed list as models.names and returns the saved configuration', async () => {
    const { server, patches } = createServer({ names: ['acct/haiku'] });

    const saved = await server.updateConfiguration({ allowedModels: ['acct/haiku'] });

    assert.deepEqual(patches, [{ manifest: { models: { names: ['acct/haiku'] } } }]);
    assert.deepEqual(saved.allowedModels, ['acct/haiku']);
  });

  it('sends an empty allowed list to make every model available again', async () => {
    const { server, patches } = createServer({ names: [] });

    await server.updateConfiguration({ allowedModels: [] });

    assert.deepEqual(patches, [{ manifest: { models: { names: [] } } }]);
  });

  it('keeps the allowed list and the Auto routing change in one models patch', async () => {
    const { server, patches } = createServer({ names: ['acct/haiku'] });

    await server.updateConfiguration({
      allowedModels: ['acct/haiku'],
      autoModelRouting: { candidateModels: ['acct/haiku'] },
    });

    assert.deepEqual(patches, [
      { manifest: { models: { names: ['acct/haiku'], auto_routing: { candidate_models: ['acct/haiku'] } } } },
    ]);
  });

  it('leaves models out of the patch when only another setting changes', async () => {
    const { server, patches } = createServer({ names: [] });

    await server.updateConfiguration({ webSearch: { enabled: false } });

    assert.deepEqual(patches, [{ manifest: { web_search: { enabled: false } } }]);
  });
});
