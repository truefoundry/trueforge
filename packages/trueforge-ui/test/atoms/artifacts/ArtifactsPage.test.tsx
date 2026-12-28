// @vitest-environment jsdom
import { AssistantRuntimeProvider, useExternalStoreRuntime, type ThreadMessageLike } from '@assistant-ui/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { ArtifactsButton } from '@/atoms/ArtifactsButton.js';
import { ArtifactsPage } from '@/atoms/artifacts/ArtifactsPage.js';
import { ToasterProvider } from '@/containers/ToasterContainer.js';
import { CurrentUserProvider } from '@/contexts/CurrentUserContext.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useOptionalShellMode } from '@/server/ShellModeContext.js';
import type {
  AgentBuilderCapabilitiesResponse,
  Artifact,
  ArtifactFile,
  ArtifactServer,
  ListPermissionsRequest,
  ListPermissionsResponse,
  ResourcePermission,
} from '@/server/types.js';
import { createMockArtifactAccessServer } from '../../server/mockArtifactAccessServer.js';
import {
  createMockAgentUIServer,
  createMockArtifactServer,
  createMockCatalog,
  tenantSessionSharing,
} from '../../server/mockServer.js';

// The real editor loads Monaco, which cannot run in jsdom. A stand-in that prints the value keeps source previews assertable.
vi.mock('@/atoms/MonacoEditorCore.js', async () => {
  const { createElement } = await import('react');
  return {
    MonacoEditorCore: ({ value }: { value: string }) => createElement('div', { 'data-testid': 'monaco' }, value),
  };
});

// The chrome shows only when capabilities report artifacts enabled.
const enabledCapabilities: AgentBuilderCapabilitiesResponse['data'] = {
  sandbox: { enabled: true },
  skill: { enabled: true },
  autoModelRouting: { status: 'disabled' },
  sessionSharing: tenantSessionSharing,
  artifacts: { status: 'enabled' },
};

const subject = { subjectId: 'user-1', subjectType: 'user', subjectDisplayName: 'alice' };

function artifact({
  isDir = false,
  ...overrides
}: Partial<Artifact> & Pick<Artifact, 'id' | 'name'> & { isDir?: boolean }): Artifact {
  return {
    createdBySubject: subject,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-02T00:00:00.000Z',
    filesMetadata: { isDir, sizeBytes: 10, entryPoint: isDir ? 'index.html' : 'index.md' },
    ...overrides,
  };
}

const q4Brief = artifact({ id: 'a1', name: 'Q4 brief' });
const sample = [q4Brief, artifact({ id: 'a2', name: 'Eval results' })];

// FilePreviewProvider reads thread state, so the page needs a runtime like the real layouts give it.
function WithRuntime({ children }: { children: ReactNode }) {
  const runtime = useExternalStoreRuntime({
    messages: [] as ThreadMessageLike[],
    isRunning: false,
    convertMessage: (next: ThreadMessageLike) => next,
    onNew: async () => {},
  });
  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
}

function renderWith(
  artifactServer: ArtifactServer | undefined,
  ui = <ArtifactsPage />,
  {
    shareAs,
    manageIds,
    readIds = [],
    listPermissions = vi.fn(async ({ resourceIds }: { resourceIds: string[] }): Promise<ListPermissionsResponse> => ({
      data: {
        type: 'artifact',
        permissions: Object.fromEntries(
          resourceIds.map(id => {
            const granted: ResourcePermission[] = [];
            if (manageIds?.includes(id) === true) granted.push('MANAGE');
            if (readIds.includes(id)) granted.push('READ');
            return [id, granted];
          }),
        ),
      },
    })),
  }: {
    shareAs?: string;
    manageIds?: string[];
    readIds?: string[];
    listPermissions?: (request: ListPermissionsRequest) => Promise<ListPermissionsResponse>;
  } = {},
) {
  const server = createMockAgentUIServer({
    catalog: createMockCatalog(),
    ...(artifactServer === undefined ? {} : { artifacts: artifactServer }),
    ...(shareAs === undefined ? {} : { artifactAccess: createMockArtifactAccessServer() }),
    ...(manageIds === undefined && readIds.length === 0 ? {} : { permissions: { listPermissions } }),
  });
  return render(
    <WithRuntime>
      <ServerProvider server={server} capabilities={enabledCapabilities}>
        <CurrentUserProvider
          currentUser={{ displayName: 'someone', ...(shareAs === undefined ? {} : { subjectId: shareAs }) }}
        >
          <ShellModeProvider agentConfig={{ mode: 'AgentLibraryWithComposer' }}>{ui}</ShellModeProvider>
        </CurrentUserProvider>
      </ServerProvider>
    </WithRuntime>,
  );
}

function OpenArtifactRoute({ shared }: { shared: boolean }) {
  const shell = useOptionalShellMode();
  const opened = useRef(false);
  useEffect(() => {
    if (shell == null || opened.current) return;
    opened.current = true;
    shell.setArtifactsOpen(true);
    if (shared) shell.setSharedArtifactRef('q4-brief--a1');
    else shell.setArtifactRef('q4-brief--a1');
  }, [shared, shell]);
  return null;
}

beforeAll(() => {
  // jsdom has no <dialog> modal support, which the edit dialog relies on.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.show = function show() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

describe('ArtifactsPage', () => {
  it('lists artifacts with their size and creator, without type or version', async () => {
    renderWith(createMockArtifactServer({ listArtifacts: vi.fn(async () => ({ data: sample })) }));
    expect(await screen.findByText('Q4 brief')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Size' })).toBeInTheDocument();
    expect(screen.getAllByText('0.01 KB')).toHaveLength(2);
    expect(screen.getByRole('columnheader', { name: 'Created by' })).toBeInTheDocument();
    expect(screen.getAllByText('alice').length).toBeGreaterThan(0);
    expect(screen.queryByRole('columnheader', { name: 'Type' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Version' })).not.toBeInTheDocument();
    expect(screen.queryByText('v2')).not.toBeInTheDocument();
  });

  it('sorts the loaded page by name and by updated date', async () => {
    const rows = [
      artifact({ id: 'a1', name: 'Zulu', updatedAt: '2024-01-02T00:00:00.000Z' }),
      artifact({ id: 'a2', name: 'Alpha', updatedAt: '2024-01-03T00:00:00.000Z' }),
      artifact({ id: 'a3', name: 'Mike', updatedAt: '2024-01-01T00:00:00.000Z' }),
    ];
    renderWith(createMockArtifactServer({ listArtifacts: vi.fn(async () => ({ data: rows })) }));
    await screen.findByText('Zulu');

    const rowNames = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map(row => row.querySelector('td')?.textContent ?? '');

    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(rowNames()).toEqual(['Alpha', 'Mike', 'Zulu']);
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'ascending');

    fireEvent.click(screen.getByRole('button', { name: 'Updated' }));
    expect(rowNames()).toEqual(['Mike', 'Zulu', 'Alpha']);
    fireEvent.click(screen.getByRole('button', { name: 'Updated' }));
    expect(rowNames()).toEqual(['Alpha', 'Zulu', 'Mike']);
  });

  it('shows the empty state and a friendly load error', async () => {
    const { unmount } = renderWith(createMockArtifactServer());
    expect(await screen.findByRole('heading', { name: 'No artifacts yet' })).toBeInTheDocument();
    unmount();

    renderWith(
      createMockArtifactServer({
        listArtifacts: vi.fn(async () => {
          throw new TypeError('Failed to fetch');
        }),
      }),
    );
    expect(await screen.findByRole('heading', { name: "Couldn't load artifacts" })).toBeInTheDocument();
    expect(screen.queryByText('Failed to fetch')).not.toBeInTheDocument();
  });

  it('offers no owner filter, since the list API has no scope param yet', async () => {
    renderWith(createMockArtifactServer({ listArtifacts: async () => ({ data: sample }) }));
    await screen.findByText('Q4 brief');
    expect(screen.queryByRole('button', { name: 'Filter artifacts' })).not.toBeInTheDocument();
  });

  it('sends the debounced search text as name', async () => {
    const listArtifacts = vi.fn(async () => ({ data: sample }));
    renderWith(createMockArtifactServer({ listArtifacts }));
    await screen.findByText('Q4 brief');
    fireEvent.change(screen.getByPlaceholderText('Search artifacts by name'), { target: { value: ' brief ' } });
    await waitFor(() => expect(listArtifacts).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'brief' })));
  });

  it('opens the preview in a drawer from a row click by reading the artifact file', async () => {
    const readArtifactFile = vi.fn(async () => new Blob(['# Hello'], { type: 'text/markdown' }));
    renderWith(createMockArtifactServer({ listArtifacts: async () => ({ data: sample }), readArtifactFile }));
    fireEvent.click(await screen.findByText('Q4 brief'));
    await waitFor(() => expect(readArtifactFile).toHaveBeenCalledWith({ id: 'a1' }));
    const drawer = await screen.findByRole('dialog', { name: 'Q4 brief' });
    expect(drawer).toBeInTheDocument();
    // Drawer already fills the pane; expand/compress would be a no-op, so they stay hidden.
    expect(within(drawer).queryByRole('button', { name: 'Full page' })).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Exit full page' })).not.toBeInTheDocument();
  });

  it('puts the artifact in the URL on open, and deep-links by id', async () => {
    const readArtifactFile = vi.fn(async () => new Blob(['# Hello'], { type: 'text/markdown' }));
    const getArtifact = vi.fn(async () => q4Brief);
    const artifacts = createMockArtifactServer({
      listArtifacts: async () => ({ data: sample }),
      getArtifact,
      readArtifactFile,
    });
    function RefProbe() {
      const shell = useOptionalShellMode();
      // The shell only publishes artifactRef while the artifacts page is open.
      const opened = useRef(false);
      useEffect(() => {
        if (shell == null || opened.current) return;
        opened.current = true;
        shell.setArtifactsOpen(true);
      }, [shell]);
      return (
        <span data-testid="ref" data-open={shell?.artifactsOpen === true ? 'true' : 'false'}>
          {shell?.artifactRef ?? 'none'}
        </span>
      );
    }
    renderWith(
      artifacts,
      <>
        <ArtifactsPage />
        <RefProbe />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('ref')).toHaveAttribute('data-open', 'true'));
    fireEvent.click(await screen.findByText('Q4 brief'));
    await waitFor(() => expect(screen.getByTestId('ref')).toHaveTextContent('q4-brief--a1'));
    expect(getArtifact).not.toHaveBeenCalled();
  });

  it('opens normal artifact deep links in the panel presentation', async () => {
    const getArtifact = vi.fn(async () => q4Brief);
    renderWith(
      createMockArtifactServer({
        listArtifacts: async () => ({ data: sample }),
        getArtifact,
      }),
      <>
        <ArtifactsPage />
        <OpenArtifactRoute shared={false} />
      </>,
    );

    await waitFor(() => expect(getArtifact).toHaveBeenCalledWith({ id: 'a1' }));
    expect(await screen.findByRole('complementary', { name: 'Preview of Q4 brief' })).toHaveAttribute(
      'data-placement',
      'fill',
    );
  });

  it('hides the drawer behind a maximized shared preview', async () => {
    renderWith(
      createMockArtifactServer({
        listArtifacts: async () => ({ data: sample }),
        getArtifact: async () => q4Brief,
      }),
      <div data-slot="aui_main-pane">
        <ArtifactsPage />
        <OpenArtifactRoute shared />
      </div>,
    );

    await screen.findByRole('complementary', { name: 'Preview of Q4 brief' });
    const drawer = document.querySelector('dialog.aui-side-drawer');
    expect(drawer).toHaveClass('invisible');
  });

  it('opens shared artifact deep links in the full presentation', async () => {
    const getArtifact = vi.fn(async () => q4Brief);
    renderWith(
      createMockArtifactServer({
        listArtifacts: async () => ({ data: sample }),
        getArtifact,
      }),
      <>
        <ArtifactsPage />
        <OpenArtifactRoute shared />
      </>,
    );

    await waitFor(() => expect(getArtifact).toHaveBeenCalledWith({ id: 'a1' }));
    expect(await screen.findByRole('complementary', { name: 'Preview of Q4 brief' })).toHaveAttribute(
      'data-placement',
      'full',
    );
  });

  it('renames an artifact from the row menu and refetches the list', async () => {
    const listArtifacts = vi.fn(async () => ({ data: sample }));
    const updateArtifact = vi.fn(async ({ id, name }: { id: string; name: string }) => artifact({ id, name }));
    renderWith(createMockArtifactServer({ listArtifacts, updateArtifact }));
    await screen.findByText('Q4 brief');
    const callsBefore = listArtifacts.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Q4 brief' }));
    fireEvent.click(await screen.findByText('Edit'));
    fireEvent.change(await screen.findByLabelText('Artifact name'), { target: { value: '  Q4 summary ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(updateArtifact).toHaveBeenCalledWith({ id: 'a1', name: 'Q4 summary' }));
    await waitFor(() => expect(listArtifacts.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it('hides Share from viewers who cannot manage the artifact', async () => {
    renderWith(createMockArtifactServer({ listArtifacts: async () => ({ data: sample }) }), <ArtifactsPage />, {
      shareAs: 'someone-else',
      manageIds: [],
    });
    await screen.findByText('Q4 brief');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Q4 brief' }));
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Share' })).not.toBeInTheDocument();
  });

  it('requests grants for every listed artifact in one call', async () => {
    const listPermissions = vi.fn(
      async ({ resourceIds }: ListPermissionsRequest): Promise<ListPermissionsResponse> => ({
        data: { type: 'artifact', permissions: Object.fromEntries(resourceIds.map(id => [id, ['READ']])) },
      }),
    );
    renderWith(createMockArtifactServer({ listArtifacts: async () => ({ data: sample }) }), <ArtifactsPage />, {
      shareAs: 'user-1',
      readIds: ['a1', 'a2'],
      listPermissions,
    });
    await screen.findByText('Q4 brief');
    const artifactCalls = () => listPermissions.mock.calls.filter(([request]) => request.resourceType === 'artifact');
    await waitFor(() => expect(artifactCalls()).toHaveLength(1));
    expect(artifactCalls()[0]?.[0].resourceIds).toEqual(['a1', 'a2']);
  });

  it('hides Download in the row menu and the preview without read access', async () => {
    renderWith(
      createMockArtifactServer({
        listArtifacts: async () => ({ data: sample }),
        readArtifactFile: async () => new Blob(['# Hello'], { type: 'text/markdown' }),
      }),
      <ArtifactsPage />,
      { readIds: ['a2'] },
    );
    fireEvent.click(await screen.findByText('Q4 brief'));
    const panel = await screen.findByRole('complementary', { name: /Preview of/ });
    expect(await within(panel).findByRole('button', { name: /^Close preview/ })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Eval results' }));
    expect(await screen.findByRole('menuitem', { name: 'Download' })).toBeInTheDocument();
  });

  it('hides Share when the host provides no artifact access port', async () => {
    renderWith(createMockArtifactServer({ listArtifacts: async () => ({ data: sample }) }));
    await screen.findByText('Q4 brief');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Q4 brief' }));
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Share' })).not.toBeInTheDocument();
  });

  it('shows Share and Delete to the creator', async () => {
    renderWith(createMockArtifactServer({ listArtifacts: async () => ({ data: sample }) }), <ArtifactsPage />, {
      shareAs: 'user-1',
    });
    await screen.findByText('Q4 brief');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Q4 brief' }));
    expect(await screen.findByRole('menuitem', { name: 'Share' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
  });

  it('hides Delete from viewers who cannot manage the artifact', async () => {
    renderWith(createMockArtifactServer({ listArtifacts: async () => ({ data: sample }) }), <ArtifactsPage />, {
      shareAs: 'someone-else',
      manageIds: [],
    });
    await screen.findByText('Q4 brief');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Q4 brief' }));
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
  });

  async function openDeleteDialog() {
    await screen.findByText('Q4 brief');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Q4 brief' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    return screen.findByRole('dialog');
  }

  it('asks before deleting and makes no call on cancel', async () => {
    const deleteArtifact = vi.fn(async () => undefined);
    renderWith(
      createMockArtifactServer({ listArtifacts: async () => ({ data: sample }), deleteArtifact }),
      <ArtifactsPage />,
      {
        shareAs: 'user-1',
      },
    );
    const dialog = await openDeleteDialog();
    expect(dialog).toHaveTextContent('This cannot be undone');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(deleteArtifact).not.toHaveBeenCalled();
  });

  it('words the delete warning by whether the artifact is a file or a folder', async () => {
    const site = artifact({ id: 'f1', name: 'Dummy site', isDir: true });
    renderWith(
      createMockArtifactServer({ listArtifacts: async () => ({ data: [q4Brief, site] }) }),
      <ArtifactsPage />,
      {
        shareAs: 'user-1',
      },
    );
    expect(await openDeleteDialog()).toHaveTextContent('Q4 brief and its file?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Dummy site' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Dummy site and all the files in this folder?');
  });

  it('shows the API message when a deep link points to a deleted artifact', async () => {
    const notFound = Object.assign(new Error('Artifact not found: a1'), { statusCode: 404 });
    renderWith(
      createMockArtifactServer({
        listArtifacts: async () => ({ data: sample }),
        getArtifact: async () => {
          throw notFound;
        },
      }),
      <ToasterProvider>
        <ArtifactsPage />
        <OpenArtifactRoute shared={false} />
      </ToasterProvider>,
    );
    expect(await screen.findByText('Artifact not found: a1')).toBeInTheDocument();
  });

  it('deletes on confirm and refetches the list', async () => {
    const listArtifacts = vi.fn(async () => ({ data: sample }));
    const deleteArtifact = vi.fn(async () => undefined);
    renderWith(createMockArtifactServer({ listArtifacts, deleteArtifact }), <ArtifactsPage />, { shareAs: 'user-1' });
    await openDeleteDialog();
    const callsBefore = listArtifacts.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteArtifact).toHaveBeenCalledWith({ id: 'a1' }));
    await waitFor(() => expect(listArtifacts.mock.calls.length).toBeGreaterThan(callsBefore));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('ignores Escape while a delete is in flight and still cleans up when it finishes', async () => {
    const listArtifacts = vi.fn(async () => ({ data: sample }));
    let finish: () => void = () => undefined;
    const deleteArtifact = vi.fn(() => new Promise<void>(resolve => (finish = resolve)));
    renderWith(createMockArtifactServer({ listArtifacts, deleteArtifact }), <ArtifactsPage />, { shareAs: 'user-1' });
    const dialog = await openDeleteDialog();
    const callsBefore = listArtifacts.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteArtifact).toHaveBeenCalled());
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    finish();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(listArtifacts.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it('keeps the dialog open with the reason when the delete is refused', async () => {
    const deleteArtifact = vi.fn(async () => {
      throw new Error('Caller lacks MANAGE access');
    });
    renderWith(
      createMockArtifactServer({ listArtifacts: async () => ({ data: sample }), deleteArtifact }),
      <ArtifactsPage />,
      {
        shareAs: 'user-1',
      },
    );
    await openDeleteDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});

describe('ArtifactsPage folder artifacts', () => {
  const site = artifact({ id: 'f1', name: 'Dummy site', isDir: true });
  const listing: Record<string, ArtifactFile[]> = {
    '': [
      { path: 'assets/', isDir: true, size: null, lastModified: null },
      { path: 'index.html', isDir: false, size: 10, lastModified: null },
    ],
    'assets/': [{ path: 'assets/app.js', isDir: false, size: 5, lastModified: null }],
  };

  function folderServer() {
    const listArtifactFiles = vi.fn(async ({ path = '' }: { id: string; path?: string }) => listing[path] ?? []);
    const readArtifactFile = vi.fn(
      async ({ path }: { id: string; path?: string }) =>
        new Blob([`contents of ${path ?? 'entry'}`], { type: 'text/plain' }),
    );
    const server = createMockArtifactServer({
      listArtifacts: async () => ({ data: [site, q4Brief] }),
      listArtifactFiles,
      readArtifactFile,
    });
    return { listArtifactFiles, readArtifactFile, server };
  }

  it('opens on the entry file with the folder files beside it, and previews each file as it is selected', async () => {
    const { listArtifactFiles, readArtifactFile, server } = folderServer();
    renderWith(server);

    fireEvent.click(await screen.findByText('Dummy site'));
    const panel = await screen.findByRole('complementary', { name: 'Preview of index.html' });
    expect(await within(panel).findByRole('button', { name: /^index\.html/ })).toHaveAttribute('aria-current', 'true');
    expect(listArtifactFiles).toHaveBeenCalledWith({ id: 'f1', path: '' });
    await waitFor(() => expect(readArtifactFile).toHaveBeenCalledWith({ id: 'f1', path: 'index.html' }));
    expect(within(panel).getByRole('button', { name: 'Download index.html' })).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole('button', { name: /^assets$/ }));
    await waitFor(() => expect(listArtifactFiles).toHaveBeenCalledWith({ id: 'f1', path: 'assets/' }));
    fireEvent.click(await within(panel).findByRole('button', { name: /app\.js/ }));

    await waitFor(() => expect(readArtifactFile).toHaveBeenCalledWith({ id: 'f1', path: 'assets/app.js' }));
    const filePanel = await screen.findByRole('complementary', { name: 'Preview of app.js' });
    await waitFor(() => expect(filePanel).toHaveTextContent('contents of assets/app.js'));
    expect(within(filePanel).getByRole('button', { name: 'Download app.js' })).toBeInTheDocument();

    // The list stays beside the preview, so another file is one click away.
    expect(within(filePanel).getByRole('button', { name: /^app\.js/ })).toHaveAttribute('aria-current', 'true');
    fireEvent.click(within(filePanel).getByRole('button', { name: /^index\.html/ }));
    await waitFor(() => expect(readArtifactFile).toHaveBeenCalledWith({ id: 'f1', path: 'index.html' }));
    expect(await screen.findByRole('complementary', { name: 'Preview of index.html' })).toBeInTheDocument();
  });

  it('starts on the entry file again when a folder is reopened after another file was picked', async () => {
    const { server } = folderServer();
    renderWith(server);

    fireEvent.click(await screen.findByText('Dummy site'));
    const panel = await screen.findByRole('complementary', { name: 'Preview of index.html' });
    fireEvent.click(within(panel).getByRole('button', { name: /^assets$/ }));
    fireEvent.click(await within(panel).findByRole('button', { name: /app\.js/ }));
    await screen.findByRole('complementary', { name: 'Preview of app.js' });

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());

    fireEvent.click(screen.getByText('Dummy site'));
    const reopened = await screen.findByRole('complementary', { name: 'Preview of index.html' });
    expect(await within(reopened).findByRole('button', { name: /^index\.html/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('shows the API message, not a generic failure, when the files are refused', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), { statusCode: 403 });
    const { server } = folderServer();
    renderWith({
      ...server,
      listArtifactFiles: vi.fn(async () => Promise.reject(forbidden)),
      readArtifactFile: vi.fn(async () => Promise.reject(forbidden)),
    });

    fireEvent.click(await screen.findByText('Dummy site'));
    const panel = await screen.findByRole('complementary', { name: 'Preview of index.html' });
    expect(await within(panel).findAllByText('Forbidden')).toHaveLength(2);
    expect(screen.queryByText("Couldn't load these files.")).not.toBeInTheDocument();
  });

  it('marks each row with a folder or file icon from its folder flag', async () => {
    const { server } = folderServer();
    renderWith(server);

    const folderRow = (await screen.findByText('Dummy site')).closest('tr');
    const fileRow = screen.getByText('Q4 brief').closest('tr');
    if (folderRow == null || fileRow == null) throw new Error('Expected both artifact rows to render');
    expect(folderRow.querySelector('svg.lucide-folder')).not.toBeNull();
    expect(fileRow.querySelector('svg.lucide-folder')).toBeNull();
    expect(fileRow.querySelector('svg.lucide-file')).not.toBeNull();
  });

  it('offers no Download for a folder, and keeps it for a file', async () => {
    const { server } = folderServer();
    const { unmount } = renderWith(server);
    await screen.findByText('Dummy site');

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Dummy site' }));
    await screen.findByRole('menuitem', { name: 'Edit' });
    expect(screen.queryByRole('menuitem', { name: 'Download' })).not.toBeInTheDocument();
    unmount();

    renderWith(server);
    await screen.findByText('Q4 brief');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Q4 brief' }));
    expect(await screen.findByRole('menuitem', { name: 'Download' })).toBeInTheDocument();
  });
});

describe('ArtifactsButton', () => {
  it('renders only when the artifacts port exists', () => {
    const withoutPort = renderWith(undefined, <ArtifactsButton compact />);
    expect(screen.queryByRole('button', { name: 'Artifacts' })).not.toBeInTheDocument();
    withoutPort.unmount();

    renderWith(createMockArtifactServer(), <ArtifactsButton compact />);
    const button = screen.getByRole('button', { name: 'Artifacts' });
    expect(button.querySelector('svg')).toHaveClass('lucide-gallery-horizontal-end');
  });
});
