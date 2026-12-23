// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ShareArtifactDialog } from '@/atoms/artifacts/ShareArtifactDialog.js';
import { ToasterProvider } from '@/containers/ToasterContainer.js';
import { CurrentUserProvider, type CurrentUser } from '@/contexts/CurrentUserContext.js';
import { ArtifactPermissionsProvider } from '@/hooks/useArtifactAllows.js';
import { resolveRoutesConfig } from '@/routing/paths.js';
import { ResolvedRoutesProvider } from '@/routing/ResolvedRoutesContext.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type {
  Artifact,
  ArtifactAccessGrant,
  ArtifactAccessServer,
  ListPermissionsRequest,
  ListPermissionsResponse,
  ResourcePermission,
} from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import {
  createMockArtifactAccessServer,
  resetMockArtifactAccessGrants,
} from '../../server/mockArtifactAccessServer.js';
import { createMockAgentUIServer } from '../../server/mockServer.js';
import { allSettingsSections } from '../../server/settingsCapabilityFixture.js';

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  // jsdom does not implement HTMLDialogElement showModal/close.
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    },
  });
  resetMockArtifactAccessGrants();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetMockArtifactAccessGrants();
  if (originalClipboard === undefined) {
    Reflect.deleteProperty(navigator, 'clipboard');
  } else {
    Object.defineProperty(navigator, 'clipboard', originalClipboard);
  }
  if (originalShowModal === undefined) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  } else {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal);
  }
  if (originalClose === undefined) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  } else {
    Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
  }
});

const artifact: Artifact = {
  id: 'art1',
  name: 'Dummy File',
  createdBySubject: { subjectId: 'owner', subjectType: 'user', subjectDisplayName: 'Sajal Preet Singh' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  filesMetadata: { isDir: false, sizeBytes: 12, entryPoint: 'Dummy File' },
};

const aliceGrant: ArtifactAccessGrant = {
  subjectType: 'user',
  subjectId: 'u1',
  role: 'artifact-viewer',
  displayName: 'Alice',
  email: 'alice@example.com',
  createdAt: '2026-01-01T00:00:00Z',
};

function renderDialog({
  grants = [],
  currentUser = { displayName: 'Sajal Preet Singh', subjectId: 'owner' },
  permissionsFrom,
  onOpenChange = vi.fn(),
}: {
  grants?: ArtifactAccessGrant[];
  currentUser?: CurrentUser;
  /** Derives the viewer's artifact permissions from the grants the server holds right now. */
  permissionsFrom?: (grants: ArtifactAccessGrant[]) => ResourcePermission[];
  onOpenChange?: (open: boolean) => void;
} = {}) {
  let serverGrants = grants;
  const listAccess = vi.fn(async () => ({ data: serverGrants }));
  const updateAccess = vi.fn<ArtifactAccessServer['updateAccess']>(async req => {
    const revokedIds = new Set((req.revoke ?? []).map(subject => subject.subjectId));
    const retained = serverGrants.filter(grant => !revokedIds.has(grant.subjectId));
    const granted = (req.grant ?? []).map((subject): ArtifactAccessGrant => ({
      ...subject,
      displayName: subject.subjectType === 'user' ? (subject.subjectId === 'u1' ? 'Alice' : 'Bob') : null,
      email: null,
      createdAt: '2026-01-02T00:00:00Z',
    }));
    serverGrants = [
      ...retained.filter(
        grant =>
          !granted.some(subject => subject.subjectType === grant.subjectType && subject.subjectId === grant.subjectId),
      ),
      ...granted,
    ];
  });
  const searchUsers = vi.fn(async () => ({
    data: [
      { id: 'u1', displayName: 'Alice', email: 'alice@example.com' },
      { id: 'u2', displayName: 'Bob', email: 'bob@example.com' },
    ],
  }));
  const artifactAccess = {
    listAccess,
    updateAccess,
    searchUsers,
  };
  const server = createMockAgentUIServer({
    getMe: vi.fn(async () => ({ tenantId: 'acme' })),
    artifactAccess,
    ...(permissionsFrom === undefined
      ? {}
      : {
          permissions: {
            listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
              data: { type: 'artifact', permissions: { art1: permissionsFrom(serverGrants) } },
            })),
          },
        }),
    getCapabilities: async () => ({
      data: {
        sandbox: { enabled: true, environments: { enabled: true } },
        skill: { enabled: true },
        settings: allSettingsSections(true),
        autoModelRouting: { status: 'not_supported' },
        sessionSharing: { granularity: 'subject' },
      },
    }),
  });

  render(
    <SlotsProvider>
      <ToasterProvider>
        <ServerProvider server={server}>
          <ResolvedRoutesProvider routes={resolveRoutesConfig()}>
            <CurrentUserProvider currentUser={currentUser}>
              <ShareArtifactDialog artifact={artifact} open onOpenChange={onOpenChange} />
            </CurrentUserProvider>
          </ResolvedRoutesProvider>
        </ServerProvider>
      </ToasterProvider>
    </SlotsProvider>,
  );
  return { listAccess, updateAccess, searchUsers };
}

describe('ShareArtifactDialog', () => {
  it('shows the artifact title and owner, and hides Share URL while restricted', async () => {
    renderDialog();
    expect(await screen.findByText('Share "Dummy File"')).toBeInTheDocument();
    expect(screen.getByText('Sajal Preet Singh (you)')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.queryByLabelText('Share URL')).not.toBeInTheDocument();
  });

  it('marks the owner as you when the current user owns the artifact', async () => {
    renderDialog({ currentUser: { displayName: 'Sajal Preet Singh', subjectId: 'owner' } });
    expect(await screen.findByText('Sajal Preet Singh (you)')).toBeInTheDocument();
  });

  it('lists collaborators with role dropdowns and updates a role', async () => {
    const { updateAccess } = renderDialog({ grants: [aliceGrant] });
    expect(await screen.findByText('Alice')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Access role for Alice' }));
    expect(screen.getByRole('menuitem', { name: 'Can view' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Can edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Can manage' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Can edit' }));

    await waitFor(() => {
      expect(updateAccess).toHaveBeenCalledWith({
        artifactId: 'art1',
        revoke: [{ subjectId: 'u1' }],
        grant: [{ subjectType: 'user', subjectId: 'u1', role: 'artifact-editor' }],
      });
    });
  });

  it('offers view and edit only for tenant-wide access, not manage', async () => {
    renderDialog({
      grants: [
        {
          subjectType: 'tenant',
          subjectId: 'acme',
          role: 'artifact-viewer',
          displayName: null,
          email: null,
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    await screen.findByText('Share "Dummy File"');

    fireEvent.click(screen.getByRole('button', { name: 'Tenant access role' }));
    expect(screen.getByRole('menuitem', { name: 'Can view' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Can edit' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Can manage' })).not.toBeInTheDocument();
  });

  it('invites a user as viewer without a role picker and excludes people who already have access', async () => {
    const { updateAccess, searchUsers } = renderDialog({ grants: [aliceGrant] });
    await screen.findByText('Alice');

    fireEvent.change(screen.getByLabelText('Search users'), { target: { value: 'b' } });
    await waitFor(() => {
      expect(searchUsers).toHaveBeenCalledWith({ query: 'b', limit: 25 });
    });

    const results = await screen.findByRole('listbox', { name: 'Matching users' });
    expect(within(results).queryByText('Alice')).not.toBeInTheDocument();
    fireEvent.click(await within(results).findByRole('option', { name: /Bob/ }));

    expect(screen.queryByRole('button', { name: 'Invite access role' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => {
      expect(updateAccess).toHaveBeenCalledWith({
        artifactId: 'art1',
        grant: [{ subjectType: 'user', subjectId: 'u2', role: 'artifact-viewer' }],
      });
    });
  });

  it('removes a collaborator from the role menu', async () => {
    const { updateAccess } = renderDialog({ grants: [aliceGrant] });
    expect(screen.queryByRole('button', { name: 'Remove Alice' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Access role for Alice' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove access' }));
    await waitFor(() => {
      expect(updateAccess).toHaveBeenCalledWith({ artifactId: 'art1', revoke: [{ subjectId: 'u1' }] });
    });
  });

  it('closes once the viewer removes their own manage access', async () => {
    const selfGrant: ArtifactAccessGrant = { ...aliceGrant, role: 'artifact-manager' };
    const onOpenChange = vi.fn();
    renderDialog({
      grants: [selfGrant],
      currentUser: { displayName: 'Alice', subjectId: 'u1' },
      permissionsFrom: grants => (grants.some(grant => grant.subjectId === 'u1') ? ['MANAGE'] : ['READ']),
      onOpenChange,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Access role for Alice' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove access' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('stays open while grants reload after the artifact leaves the list batch', async () => {
    const other: Artifact = { ...artifact, id: 'art2', name: 'Other' };
    const manage: ListPermissionsResponse = {
      data: { type: 'artifact', permissions: { art1: ['MANAGE'], art2: ['MANAGE'] } },
    };
    let resolveSingle: (response: ListPermissionsResponse) => void = () => undefined;
    const listPermissions = vi.fn(({ resourceIds }: ListPermissionsRequest): Promise<ListPermissionsResponse> =>
      resourceIds.length > 1
        ? Promise.resolve(manage)
        : new Promise(resolve => {
            resolveSingle = resolve;
          }),
    );
    const onOpenChange = vi.fn();
    const server = createMockAgentUIServer({
      getMe: vi.fn(async () => ({ tenantId: 'acme' })),
      artifactAccess: createMockArtifactAccessServer(),
      permissions: { listPermissions },
    });
    const renderTree = (listed: Artifact[]) => (
      <SlotsProvider>
        <ToasterProvider>
          <ServerProvider server={server}>
            <ResolvedRoutesProvider routes={resolveRoutesConfig()}>
              <CurrentUserProvider currentUser={{ displayName: 'Someone', subjectId: 'someone' }}>
                <ArtifactPermissionsProvider artifacts={listed}>
                  <ShareArtifactDialog artifact={artifact} open onOpenChange={onOpenChange} />
                </ArtifactPermissionsProvider>
              </CurrentUserProvider>
            </ResolvedRoutesProvider>
          </ServerProvider>
        </ToasterProvider>
      </SlotsProvider>
    );
    const { rerender } = render(renderTree([artifact, other]));
    // The search field only works once manage access and grants have loaded.
    await screen.findByLabelText('Search users');

    rerender(renderTree([other]));
    await waitFor(() =>
      expect(listPermissions).toHaveBeenCalledWith({ resourceType: 'artifact', resourceIds: ['art1'] }),
    );
    resolveSingle({ data: { type: 'artifact', permissions: { art1: ['MANAGE'] } } });
    await waitFor(() => expect(screen.getByText('Share "Dummy File"')).toBeInTheDocument());
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('copies the share URL once someone has access', async () => {
    renderDialog({ grants: [aliceGrant] });
    expect(await screen.findByLabelText('Share URL')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledOnce();
    });
    expect(String(writeText.mock.calls[0]?.[0])).toContain('/artifacts/share/');
  });

  it('works with the mock artifact access server when no port is wired', async () => {
    const mock = createMockArtifactAccessServer();
    const server = createMockAgentUIServer({
      getMe: vi.fn(async () => ({ tenantId: 'acme' })),
      artifactAccess: mock,
      getCapabilities: async () => ({
        data: {
          sandbox: { enabled: true, environments: { enabled: true } },
          skill: { enabled: true },
          settings: allSettingsSections(true),
          autoModelRouting: { status: 'not_supported' },
          sessionSharing: { granularity: 'subject' },
        },
      }),
    });
    render(
      <SlotsProvider>
        <ToasterProvider>
          <ServerProvider server={server}>
            <ResolvedRoutesProvider routes={resolveRoutesConfig()}>
              <ShareArtifactDialog artifact={artifact} open onOpenChange={vi.fn()} />
            </ResolvedRoutesProvider>
          </ServerProvider>
        </ToasterProvider>
      </SlotsProvider>,
    );
    expect(await screen.findByText('Share "Dummy File"')).toBeInTheDocument();
  });

  it('anchors the share panel to a trigger instead of a modal', async () => {
    const server = createMockAgentUIServer({
      getMe: vi.fn(async () => ({ tenantId: 'acme' })),
      artifactAccess: createMockArtifactAccessServer(),
      getCapabilities: async () => ({
        data: {
          sandbox: { enabled: true, environments: { enabled: true } },
          skill: { enabled: true },
          settings: allSettingsSections(true),
          autoModelRouting: { status: 'not_supported' },
          sessionSharing: { granularity: 'subject' },
        },
      }),
    });
    render(
      <SlotsProvider>
        <ToasterProvider>
          <ServerProvider server={server}>
            <ResolvedRoutesProvider routes={resolveRoutesConfig()}>
              <CurrentUserProvider currentUser={{ displayName: 'Sajal Preet Singh', subjectId: 'owner' }}>
                <ShareArtifactDialog
                  artifact={artifact}
                  trigger={<button type="button" aria-label="Share Dummy File" />}
                />
              </CurrentUserProvider>
            </ResolvedRoutesProvider>
          </ServerProvider>
        </ToasterProvider>
      </SlotsProvider>,
    );

    expect(screen.queryByText('Share "Dummy File"')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Share Dummy File' }));
    expect(await screen.findByText('Share "Dummy File"')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Share Dummy File' })).not.toBeInTheDocument();
  });
});
