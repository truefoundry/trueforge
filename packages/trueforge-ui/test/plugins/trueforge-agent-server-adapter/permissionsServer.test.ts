import { describe, expect, it, vi } from 'vitest';

import { createTrueForgeAgentUIServer } from '@/plugins/trueforge-agent-server-adapter/index.js';
import { createHarnessPermissionsServer } from '@/plugins/trueforge-agent-server-adapter/permissionsServer.js';
import type { ListPermissionsResponse, PermissionsServer } from '@/server/types.js';

describe('createHarnessPermissionsServer', () => {
  it('delegates list requests to the generated internal SDK client', async () => {
    const fetchMock: typeof fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('https://trueforge.test/api/internal/list-permissions');
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe(JSON.stringify({ resources: [{ resource_type: 'agent', resource_ids: ['agent-1'] }] }));
      return Response.json({ data: [{ type: 'agent', permissions: { 'agent-1': ['USE'] } }] });
    });
    const server = createHarnessPermissionsServer({
      baseUrl: 'https://trueforge.test',
      token: 'test-token',
      fetch: fetchMock,
    });

    await expect(server.listPermissions({ resourceType: 'agent', resourceIds: ['agent-1'] })).resolves.toEqual({
      data: { type: 'agent', permissions: { 'agent-1': ['USE'] } },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('delegates artifact requests to the SDK', async () => {
    const fetchMock: typeof fetch = vi.fn(async (_input, init) => {
      expect(init?.body).toBe(
        JSON.stringify({ resources: [{ resource_type: 'artifact', resource_ids: ['artifact-1'] }] }),
      );
      return Response.json({ data: [{ type: 'artifact', permissions: { 'artifact-1': ['READ', 'WRITE'] } }] });
    });
    const server = createHarnessPermissionsServer({
      baseUrl: 'https://trueforge.test',
      token: 'test-token',
      fetch: fetchMock,
    });

    await expect(server.listPermissions({ resourceType: 'artifact', resourceIds: ['artifact-1'] })).resolves.toEqual({
      data: { type: 'artifact', permissions: { 'artifact-1': ['READ', 'WRITE'] } },
    });
  });
});

describe('createTrueForgeAgentUIServer permissions', () => {
  it('enables Harness permissions by default', () => {
    const server = createTrueForgeAgentUIServer({ fetch: vi.fn() });
    expect(server.permissions?.listPermissions).toEqual(expect.any(Function));
  });

  it('attaches the built-in artifacts port by default', () => {
    expect(createTrueForgeAgentUIServer({ fetch: vi.fn() }).artifacts?.listArtifacts).toEqual(expect.any(Function));
  });

  it('preserves an explicit permissions port', () => {
    const permissions: PermissionsServer = {
      listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
        data: { type: 'agent', permissions: {} },
      })),
    };
    const server = createTrueForgeAgentUIServer({ fetch: vi.fn(), permissions });
    expect(server.permissions).toBe(permissions);
  });
});
