// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createServerQueryClient, ServerQueryClientContext } from '@/server/queryClient.js';
import { queryKeys } from '@/server/queryKeys.js';
import type {
  Artifact,
  ArtifactAccessGrant,
  ArtifactAccessServer,
  ListPermissionsResponse,
  PermissionsServer,
} from '@/server/types.js';

type ServerHookValue = {
  getMe: () => Promise<{ tenantId: string }>;
  artifactAccess?: ArtifactAccessServer;
  sessionAccess?: { searchUsers: ArtifactAccessServer['searchUsers'] };
};

const useOptionalServer = vi.hoisted(() => vi.fn<() => ServerHookValue | null>());
const useOptionalPermissionsServer = vi.hoisted(() => vi.fn<() => PermissionsServer | undefined>());
const showError = vi.hoisted(() => vi.fn());
const showSuccess = vi.hoisted(() => vi.fn());

vi.mock('@/server/ServerContext.js', () => ({ useOptionalPermissionsServer, useOptionalServer }));
vi.mock('@/containers/ToasterContainer.js', () => ({
  useToasterOptional: () => ({ showError, showSuccess }),
}));
vi.mock('@/routing/ResolvedRoutesContext.js', () => ({ useOptionalResolvedRoutes: () => undefined }));
vi.mock('@/routing/paths.js', () => ({
  buildArtifactShareHref: () => 'https://app.test/artifacts/dummy--art1',
}));

import { useShareArtifactDialog } from '@/hooks/useShareArtifactDialog.js';

const artifact: Artifact = {
  id: 'art1',
  name: 'Dummy File',
  createdBySubject: { subjectId: 'owner', subjectType: 'user', subjectDisplayName: 'Owner' },
  createdAt: '2026-10-22T00:00:00Z',
  updatedAt: '2026-10-22T00:00:00Z',
  filesMetadata: { isDir: false, sizeBytes: 10, entryPoint: 'Dummy File' },
};

function grant(overrides: Partial<ArtifactAccessGrant>): ArtifactAccessGrant {
  return {
    subjectType: 'user',
    subjectId: 'u1',
    role: 'artifact-viewer',
    displayName: 'Alice',
    email: 'alice@example.com',
    createdAt: '2026-10-22T00:00:00Z',
    ...overrides,
  };
}

function flushNotifications() {
  return act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
}

describe('useShareArtifactDialog', () => {
  const listAccess = vi.fn<ArtifactAccessServer['listAccess']>();
  const updateAccess = vi.fn<ArtifactAccessServer['updateAccess']>();
  const searchUsers = vi.fn<ArtifactAccessServer['searchUsers']>();

  beforeEach(() => {
    vi.clearAllMocks();
    useOptionalPermissionsServer.mockReturnValue(undefined);
    listAccess.mockResolvedValue({ data: [grant({})] });
    updateAccess.mockResolvedValue(undefined);
    searchUsers.mockResolvedValue({ data: [] });
    useOptionalServer.mockReturnValue({
      getMe: () => Promise.resolve({ tenantId: 't1' }),
      artifactAccess: { listAccess, updateAccess, searchUsers },
    });
  });

  afterEach(cleanup);

  it('loads owner, collaborators, and permission from access grants', async () => {
    listAccess.mockResolvedValue({
      data: [
        grant({}),
        grant({
          subjectType: 'tenant',
          subjectId: 't1',
          role: 'artifact-editor',
          displayName: null,
          email: null,
        }),
      ],
    });
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    expect(result.current.owner).toEqual({ id: 'owner', displayName: 'Owner' });
    expect(result.current.collaborators.map(item => item.subjectId)).toEqual(['u1']);
    expect(result.current.permission).toBe('tenant');
    expect(result.current.tenantRole).toBe('artifact-editor');
    expect(result.current.tenantId).toBe('t1');
  });

  it('reads every grants page so a tenant grant on a later page is not missed', async () => {
    listAccess.mockImplementation(async ({ pageToken }) =>
      pageToken === 'page-2'
        ? {
            data: [
              grant({
                subjectType: 'tenant',
                subjectId: 't1',
                role: 'artifact-editor',
                displayName: null,
                email: null,
              }),
            ],
          }
        : { data: [grant({})], nextPageToken: 'page-2' },
    );
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    expect(listAccess).toHaveBeenCalledWith({ artifactId: 'art1' });
    expect(listAccess).toHaveBeenCalledWith({ artifactId: 'art1', pageToken: 'page-2' });
    expect(result.current.collaborators.map(item => item.subjectId)).toEqual(['u1']);
    expect(result.current.permission).toBe('tenant');
    expect(result.current.tenantRole).toBe('artifact-editor');
  });

  it('grants tenant access as viewer by default and updates the tenant role', async () => {
    listAccess.mockResolvedValue({ data: [] });
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    await act(() => result.current.changePermission('tenant'));
    expect(updateAccess).toHaveBeenCalledWith({
      artifactId: 'art1',
      grant: [{ subjectType: 'tenant', subjectId: 't1', role: 'artifact-viewer' }],
    });

    listAccess.mockResolvedValue({
      data: [
        grant({
          subjectType: 'tenant',
          subjectId: 't1',
          role: 'artifact-viewer',
          displayName: null,
          email: null,
        }),
      ],
    });
    await act(() => result.current.load());
    await act(() => result.current.changeTenantRole('artifact-editor'));
    expect(updateAccess).toHaveBeenCalledWith({
      artifactId: 'art1',
      revoke: [{ subjectId: 't1' }],
      grant: [{ subjectType: 'tenant', subjectId: 't1', role: 'artifact-editor' }],
    });

    updateAccess.mockClear();
    await act(() => result.current.changeTenantRole('artifact-manager'));
    expect(updateAccess).not.toHaveBeenCalled();
  });

  it('invites collaborators with a role and removes them', async () => {
    listAccess.mockResolvedValue({ data: [] });
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    await act(() =>
      result.current.invite([{ id: 'u2', displayName: 'Bob', email: 'bob@example.com' }], 'artifact-editor'),
    );
    expect(updateAccess).toHaveBeenCalledWith({
      artifactId: 'art1',
      grant: [{ subjectType: 'user', subjectId: 'u2', role: 'artifact-editor' }],
    });

    listAccess.mockResolvedValue({
      data: [grant({ subjectId: 'u2', displayName: 'Bob', role: 'artifact-editor' })],
    });
    await act(() => result.current.load());
    await act(() => result.current.removeCollaborator('u2'));
    expect(updateAccess).toHaveBeenCalledWith({ artifactId: 'art1', revoke: [{ subjectId: 'u2' }] });
  });

  it('optimistically updates a collaborator role and rolls back on failure', async () => {
    const queryClient = createServerQueryClient();
    queryClient.setQueryData(queryKeys.artifacts.grants('art1'), [grant({ role: 'artifact-viewer' })]);
    updateAccess.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useShareArtifactDialog(artifact), {
      wrapper: ({ children }) => (
        <ServerQueryClientContext.Provider value={queryClient}>{children}</ServerQueryClientContext.Provider>
      ),
    });
    await act(() => result.current.load());
    await flushNotifications();

    await act(() => result.current.changeCollaboratorRole({ subjectId: 'u1', role: 'artifact-editor' }));
    await flushNotifications();
    await waitFor(() => {
      expect(showError).toHaveBeenCalled();
    });
    expect(result.current.collaborators[0]?.role).toBe('artifact-viewer');
  });

  it('copies the share URL and toasts success', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    listAccess.mockResolvedValue({ data: [grant({})] });
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());
    await act(() => result.current.copySharedArtifactLink());

    expect(writeText).toHaveBeenCalledWith('https://app.test/artifacts/dummy--art1');
    expect(showSuccess).toHaveBeenCalled();
  });

  it('hides share controls when artifactAccess is absent', async () => {
    useOptionalServer.mockReturnValue({
      getMe: () => Promise.resolve({ tenantId: 't1' }),
    });
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    expect(result.current.canManage).toBe(false);
    expect(result.current.canShare).toBe(false);
    await act(() =>
      result.current.invite(
        [{ id: 'user-alice', displayName: 'Alice Chen', email: 'alice@example.com' }],
        'artifact-viewer',
      ),
    );
    expect(updateAccess).not.toHaveBeenCalled();
  });

  it('requires MANAGE permission when a real artifact access port is present', async () => {
    useOptionalPermissionsServer.mockReturnValue({
      listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
        data: { type: 'artifact', permissions: { art1: ['READ'] } },
      })),
    });

    const { result } = renderHook(() => useShareArtifactDialog(artifact));

    await waitFor(() => {
      expect(result.current.canManage).toBe(false);
    });
    expect(result.current.canShare).toBe(false);
  });

  it('keeps sharing locked until grants load once MANAGE resolves after open', async () => {
    useOptionalPermissionsServer.mockReturnValue({
      listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
        data: { type: 'artifact', permissions: { art1: ['MANAGE'] } },
      })),
    });
    let resolveGrants: (value: { data: ArtifactAccessGrant[] }) => void = () => undefined;
    listAccess.mockReturnValue(
      new Promise(resolve => {
        resolveGrants = resolve;
      }),
    );

    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    await waitFor(() => {
      expect(listAccess).toHaveBeenCalled();
    });
    expect(result.current.canManage).toBe(true);
    expect(result.current.loading).toBe(true);
    expect(result.current.canShare).toBe(false);
    expect(result.current.canChangePermission).toBe(false);

    resolveGrants({
      data: [
        grant({ subjectType: 'tenant', subjectId: 't1', role: 'artifact-editor', displayName: null, email: null }),
      ],
    });
    await waitFor(() => {
      expect(result.current.canShare).toBe(true);
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.permission).toBe('tenant');
  });
});
