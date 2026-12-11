// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createServerQueryClient, ServerQueryClientContext } from '@/server/queryClient.js';
import { queryKeys } from '@/server/queryKeys.js';
import type { Artifact, ArtifactAccessGrant, ArtifactAccessServer } from '@/server/types.js';

type ServerHookValue = {
  getMe: () => Promise<{ tenantId: string }>;
  artifactAccess?: ArtifactAccessServer;
  sessionAccess?: { searchUsers: ArtifactAccessServer['searchUsers'] };
};

const useOptionalServer = vi.hoisted(() => vi.fn<() => ServerHookValue | null>());
const useOptionalCurrentUser = vi.hoisted(() => vi.fn<() => { displayName: string; subjectId?: string } | undefined>());
const showError = vi.hoisted(() => vi.fn());
const showSuccess = vi.hoisted(() => vi.fn());

vi.mock('@/server/ServerContext.js', () => ({ useOptionalServer }));
vi.mock('@/containers/ToasterContainer.js', () => ({
  useToasterOptional: () => ({ showError, showSuccess }),
}));
vi.mock('@/contexts/CurrentUserContext.js', () => ({ useOptionalCurrentUser }));
vi.mock('@/routing/ResolvedRoutesContext.js', () => ({ useOptionalResolvedRoutes: () => undefined }));
vi.mock('@/routing/paths.js', () => ({
  buildArtifactShareHref: () => 'https://app.test/artifacts/dummy--art1',
}));

import { useShareArtifactDialog } from '@/hooks/useShareArtifactDialog.js';
import { resetMockArtifactAccessGrants } from '@/server/mockArtifactAccessServer.js';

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
    role: 'viewer',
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
  const grantAccess = vi.fn<ArtifactAccessServer['grantAccess']>();
  const updateAccess = vi.fn<ArtifactAccessServer['updateAccess']>();
  const revokeAccess = vi.fn<ArtifactAccessServer['revokeAccess']>();
  const searchUsers = vi.fn<ArtifactAccessServer['searchUsers']>();

  beforeEach(() => {
    vi.clearAllMocks();
    resetMockArtifactAccessGrants();
    useOptionalCurrentUser.mockReturnValue({ displayName: 'Owner', subjectId: 'owner' });
    listAccess.mockResolvedValue([grant({})]);
    grantAccess.mockImplementation(async ({ subjects }) => subjects.map(subject => grant(subject)));
    updateAccess.mockImplementation(async req => grant(req));
    revokeAccess.mockResolvedValue(undefined);
    searchUsers.mockResolvedValue({ data: [] });
    useOptionalServer.mockReturnValue({
      getMe: () => Promise.resolve({ tenantId: 't1' }),
      artifactAccess: { listAccess, grantAccess, updateAccess, revokeAccess, searchUsers },
    });
  });

  afterEach(cleanup);

  it('loads owner, collaborators, and permission from access grants', async () => {
    listAccess.mockResolvedValue([
      grant({}),
      grant({ subjectType: 'tenant', subjectId: 't1', role: 'editor', displayName: null, email: null }),
    ]);
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    expect(result.current.owner).toEqual({ id: 'owner', displayName: 'Owner' });
    expect(result.current.collaborators.map(item => item.subjectId)).toEqual(['u1']);
    expect(result.current.permission).toBe('tenant');
    expect(result.current.tenantRole).toBe('editor');
    expect(result.current.tenantId).toBe('t1');
  });

  it('grants tenant access as viewer by default and updates the tenant role', async () => {
    listAccess.mockResolvedValue([]);
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    await act(() => result.current.changePermission('tenant'));
    expect(grantAccess).toHaveBeenCalledWith({
      artifactId: 'art1',
      subjects: [{ subjectType: 'tenant', subjectId: 't1', role: 'viewer' }],
    });

    listAccess.mockResolvedValue([
      grant({ subjectType: 'tenant', subjectId: 't1', role: 'viewer', displayName: null, email: null }),
    ]);
    await act(() => result.current.load());
    await act(() => result.current.changeTenantRole('editor'));
    expect(updateAccess).toHaveBeenCalledWith({
      artifactId: 'art1',
      subjectType: 'tenant',
      subjectId: 't1',
      role: 'editor',
    });
  });

  it('invites collaborators with a role and removes them', async () => {
    listAccess.mockResolvedValue([]);
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    await act(() => result.current.invite([{ id: 'u2', displayName: 'Bob', email: 'bob@example.com' }], 'editor'));
    expect(grantAccess).toHaveBeenCalledWith({
      artifactId: 'art1',
      subjects: [{ subjectType: 'user', subjectId: 'u2', role: 'editor' }],
    });

    listAccess.mockResolvedValue([grant({ subjectId: 'u2', displayName: 'Bob', role: 'editor' })]);
    await act(() => result.current.load());
    await act(() => result.current.removeCollaborator('u2'));
    expect(revokeAccess).toHaveBeenCalledWith({ artifactId: 'art1', subjectType: 'user', subjectId: 'u2' });
  });

  it('optimistically updates a collaborator role and rolls back on failure', async () => {
    const queryClient = createServerQueryClient();
    queryClient.setQueryData(queryKeys.artifacts.grants('art1'), [grant({ role: 'viewer' })]);
    updateAccess.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useShareArtifactDialog(artifact), {
      wrapper: ({ children }) => (
        <ServerQueryClientContext.Provider value={queryClient}>{children}</ServerQueryClientContext.Provider>
      ),
    });
    await act(() => result.current.load());
    await flushNotifications();

    await act(() => result.current.changeCollaboratorRole('u1', 'editor'));
    await flushNotifications();
    await waitFor(() => {
      expect(showError).toHaveBeenCalled();
    });
    expect(result.current.collaborators[0]?.role).toBe('viewer');
  });

  it('copies the share URL and toasts success', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    listAccess.mockResolvedValue([grant({})]);
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());
    await act(() => result.current.copySharedArtifactLink());

    expect(writeText).toHaveBeenCalledWith('https://app.test/artifacts/dummy--art1');
    expect(showSuccess).toHaveBeenCalled();
  });

  it('uses the mock adapter when artifactAccess is absent', async () => {
    useOptionalServer.mockReturnValue({
      getMe: () => Promise.resolve({ tenantId: 't1' }),
    });
    const { result } = renderHook(() => useShareArtifactDialog(artifact));
    await act(() => result.current.load());

    expect(result.current.canManage).toBe(true);
    expect(result.current.canShare).toBe(true);
    await act(() =>
      result.current.invite([{ id: 'user-alice', displayName: 'Alice Chen', email: 'alice@example.com' }], 'viewer'),
    );
    await waitFor(() => {
      expect(result.current.collaborators.some(grant => grant.subjectId === 'user-alice')).toBe(true);
    });
  });
});
