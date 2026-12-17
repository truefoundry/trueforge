import { describe, expect, it, vi } from 'vitest';

import { createHarnessArtifactAccessServer } from '@/plugins/trueforge-agent-server-adapter/artifactAccessServer.js';
import { createTrueForgeAgentUIServer } from '@/plugins/trueforge-agent-server-adapter/index.js';

const ASSIGNMENT = {
  subject: {
    subject_type: 'user',
    subject_id: 'user-1',
    subject_display_name: 'Ada',
  },
  role: 'artifact-viewer',
  created_at: '2026-10-28T00:00:00.000Z',
};

const USER = { id: 'user-1', display_name: 'Ada', email: 'ada@example.com' };

function jsonResponse(body: unknown): Response {
  return Response.json(body);
}

describe('createHarnessArtifactAccessServer', () => {
  it('lists grants and fills emails from the user directory', async () => {
    const fetchMock: typeof fetch = vi.fn(async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/role-assignments')) {
        expect(url.searchParams.get('resource_type')).toBe('artifact');
        expect(url.searchParams.get('resource_id')).toBe('art-1');
        return jsonResponse({ data: [ASSIGNMENT], pagination: { limit: 25 } });
      }
      expect(url.pathname).toBe('/api/v1/users');
      expect(url.searchParams.get('ids')).toBe('user-1');
      return jsonResponse({ data: [USER], pagination: { limit: 25 } });
    });
    const server = createHarnessArtifactAccessServer({
      baseUrl: 'https://trueforge.test',
      token: 'test-token',
      fetch: fetchMock,
    });

    await expect(server.listAccess({ artifactId: 'art-1' })).resolves.toEqual({
      data: [
        {
          subjectType: 'user',
          subjectId: 'user-1',
          role: 'artifact-viewer',
          displayName: 'Ada',
          email: 'ada@example.com',
          createdAt: '2026-10-28T00:00:00.000Z',
        },
      ],
    });
  });

  it('keeps team and virtual account grants with the server-resolved name', async () => {
    const fetchMock: typeof fetch = vi.fn(async input => {
      expect(new URL(String(input)).pathname).toBe('/api/v1/role-assignments');
      return jsonResponse({
        data: [
          {
            subject: { subject_type: 'team', subject_id: 'team-1', subject_display_name: 'Platform' },
            role: 'artifact-editor',
            created_at: '2026-10-28T00:00:00.000Z',
          },
          {
            subject: { subject_type: 'virtual_account', subject_id: 'va-1', subject_display_name: 'ci-bot' },
            role: 'artifact-manager',
            created_at: '2026-10-28T00:00:00.000Z',
          },
        ],
        pagination: { limit: 25 },
      });
    });
    const server = createHarnessArtifactAccessServer({
      baseUrl: 'https://trueforge.test',
      token: 'test-token',
      fetch: fetchMock,
    });

    await expect(server.listAccess({ artifactId: 'art-1' })).resolves.toEqual({
      data: [
        {
          subjectType: 'team',
          subjectId: 'team-1',
          role: 'artifact-editor',
          displayName: 'Platform',
          email: null,
          createdAt: '2026-10-28T00:00:00.000Z',
        },
        {
          subjectType: 'virtual_account',
          subjectId: 'va-1',
          role: 'artifact-manager',
          displayName: 'ci-bot',
          email: null,
          createdAt: '2026-10-28T00:00:00.000Z',
        },
      ],
    });
  });

  it('preserves tenant grants without looking them up in the user directory', async () => {
    const fetchMock: typeof fetch = vi.fn(async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/role-assignments')) {
        return jsonResponse({
          data: [
            ASSIGNMENT,
            {
              subject: {
                subject_type: 'tenant',
                subject_id: 'tenant-1',
                subject_display_name: 'tenant-1',
              },
              role: 'artifact-editor',
              created_at: '2026-10-28T00:00:00.000Z',
            },
          ],
          pagination: { limit: 25 },
        });
      }
      expect(url.searchParams.get('ids')).toBe('user-1');
      return jsonResponse({ data: [USER], pagination: { limit: 25 } });
    });
    const server = createHarnessArtifactAccessServer({
      baseUrl: 'https://trueforge.test',
      token: 'test-token',
      fetch: fetchMock,
    });

    await expect(server.listAccess({ artifactId: 'art-1' })).resolves.toEqual({
      data: [
        {
          subjectType: 'user',
          subjectId: 'user-1',
          role: 'artifact-viewer',
          displayName: 'Ada',
          email: 'ada@example.com',
          createdAt: '2026-10-28T00:00:00.000Z',
        },
        {
          subjectType: 'tenant',
          subjectId: 'tenant-1',
          role: 'artifact-editor',
          displayName: null,
          email: null,
          createdAt: '2026-10-28T00:00:00.000Z',
        },
      ],
    });
  });

  it('maps updateAccess to role-assignments grant and revoke bodies', async () => {
    const bodies: unknown[] = [];
    const fetchMock: typeof fetch = vi.fn(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/role-assignments') && init?.method === 'POST') {
        bodies.push(JSON.parse(String(init.body)));
        return jsonResponse({});
      }
      return jsonResponse({ data: [USER], pagination: { limit: 25 } });
    });
    const server = createHarnessArtifactAccessServer({
      baseUrl: 'https://trueforge.test',
      token: 'test-token',
      fetch: fetchMock,
    });

    await server.updateAccess({
      artifactId: 'art-1',
      grant: [{ subjectType: 'user', subjectId: 'user-1', role: 'artifact-editor' }],
      revoke: [{ subjectId: 'user-2' }],
    });

    expect(bodies).toEqual([
      {
        grant: [
          {
            resource: { resource_type: 'artifact', resource_id: 'art-1' },
            role: 'artifact-editor',
            subject: { subject_type: 'user', subject_id: 'user-1' },
          },
        ],
        revoke: [{ subject_id: 'user-2', resource_id: 'art-1' }],
      },
    ]);
  });

  it('searches users', async () => {
    const fetchMock: typeof fetch = vi.fn(async input => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/api/v1/users');
      expect(url.searchParams.get('query')).toBe('ada');
      expect(url.searchParams.get('limit')).toBe('25');
      return jsonResponse({
        data: [USER],
        pagination: { limit: 25, next_page_token: 'p2' },
      });
    });
    const server = createHarnessArtifactAccessServer({
      baseUrl: 'https://trueforge.test',
      token: 'test-token',
      fetch: fetchMock,
    });

    await expect(server.searchUsers({ query: 'ada', limit: 25 })).resolves.toEqual({
      data: [{ id: 'user-1', displayName: 'Ada', email: 'ada@example.com' }],
      nextPageToken: 'p2',
    });
  });
});

describe('createTrueForgeAgentUIServer artifactAccess', () => {
  it('wires the role-assignments artifact access port by default', () => {
    expect(createTrueForgeAgentUIServer({ fetch: vi.fn() }).artifactAccess?.listAccess).toEqual(expect.any(Function));
  });

  it('preserves an explicit artifactAccess port', () => {
    const artifactAccess = {
      listAccess: vi.fn(),
      updateAccess: vi.fn(),
      searchUsers: vi.fn(),
    };
    expect(createTrueForgeAgentUIServer({ fetch: vi.fn(), artifactAccess }).artifactAccess).toBe(artifactAccess);
  });
});
