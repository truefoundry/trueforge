// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { artifactPreviewKey } from '@/atoms/artifacts/artifactDisplay.js';
import { SessionArtifactsCard } from '@/atoms/artifacts/SessionArtifactsCard.js';
import { CurrentUserProvider } from '@/contexts/CurrentUserContext.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { Artifact, ListPermissionsResponse } from '@/server/types.js';
import { createMockArtifactAccessServer } from '../../server/mockArtifactAccessServer.js';
import { createMockAgentUIServer } from '../../server/mockServer.js';

const subject = { subjectId: 'user-1', subjectType: 'user', subjectDisplayName: 'alice' };

function artifact(id: string, name: string): Artifact {
  return {
    id,
    name,
    createdBySubject: subject,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-02T00:00:00.000Z',
    filesMetadata: { isDir: false, sizeBytes: 10, entryPoint: name },
  };
}

// Share needs the access port and either ownership or MANAGE on the artifact itself.
function WithShareAccess({
  children,
  subjectId = 'user-1',
  manageIds,
  accessPort = true,
}: {
  children: ReactNode;
  subjectId?: string;
  manageIds?: string[];
  accessPort?: boolean;
}) {
  const server = createMockAgentUIServer({
    ...(accessPort ? { artifactAccess: createMockArtifactAccessServer() } : {}),
    ...(manageIds === undefined
      ? {}
      : {
          permissions: {
            listPermissions: vi.fn(
              async ({ resourceIds }: { resourceIds: string[] }): Promise<ListPermissionsResponse> => ({
                data: {
                  type: 'artifact',
                  permissions: Object.fromEntries(
                    resourceIds.map(id => [id, manageIds.includes(id) ? ['MANAGE'] : []]),
                  ),
                },
              }),
            ),
          },
        }),
  });
  return (
    <ServerProvider server={server}>
      <CurrentUserProvider currentUser={{ displayName: 'someone', subjectId }}>{children}</CurrentUserProvider>
    </ServerProvider>
  );
}

const folderMetadata: Artifact['filesMetadata'] = { isDir: true, sizeBytes: 10, entryPoint: 'index.html' };

const names = ['a.png', 'b.html', 'c.csv', 'd.md', 'e.pdf', 'f.txt', 'g.png', 'h.png'];
const artifacts = names.map((name, index) => artifact(`id-${String(index)}`, name));

describe('SessionArtifactsCard', () => {
  it('lists every saved artifact without type labels', () => {
    render(<SessionArtifactsCard artifacts={artifacts} selectedKey={undefined} onOpen={vi.fn()} />);

    expect(screen.getByRole('heading', { name: 'Saved artifacts' })).toBeInTheDocument();
    expect(screen.getAllByRole('separator')).toHaveLength(7);
    expect(screen.getByText('a.png')).toBeInTheDocument();
    expect(screen.getByText('h.png')).toBeInTheDocument();
    for (const label of ['Image', 'Html', 'Pdf', 'File']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
  });

  it('shows a folder icon, not a type label, for a folder artifact', () => {
    const folder: Artifact = { ...artifact('folder-1', 'Dummy HTML CSS JS'), filesMetadata: folderMetadata };
    render(<SessionArtifactsCard artifacts={[folder]} selectedKey={undefined} onOpen={vi.fn()} />);

    const row = screen.getByRole('button', { name: 'Dummy HTML CSS JS' });
    expect(row.querySelector('svg.lucide-folder')).not.toBeNull();
    expect(screen.queryByText('Folder')).not.toBeInTheDocument();
  });

  it('shows skeleton rows instead of the empty state while the list loads', () => {
    render(<SessionArtifactsCard artifacts={[]} loading selectedKey={undefined} onOpen={vi.fn()} />);

    expect(screen.getByRole('status', { name: 'Loading artifacts' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Saved artifacts' })).toBeInTheDocument();
    expect(screen.queryByText('No saved artifacts yet')).not.toBeInTheDocument();
  });

  it('expands folders that already have an open nested file', () => {
    const folder: Artifact = { ...artifact('folder-1', 'Site'), filesMetadata: folderMetadata };
    const renderFolderFiles = vi.fn(() => <div>folder files</div>);
    render(
      <SessionArtifactsCard
        artifacts={[folder]}
        selectedKey={undefined}
        onOpen={vi.fn()}
        renderFolderFiles={renderFolderFiles}
        foldersWithOpenFile={new Set(['folder-1'])}
      />,
    );

    expect(screen.getByRole('button', { name: 'Site' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('folder files')).toBeInTheDocument();
    expect(renderFolderFiles).toHaveBeenCalledWith(folder);
  });

  it('expands a folder row in place to list its files, and collapses it again', () => {
    const folder: Artifact = { ...artifact('folder-1', 'Site'), filesMetadata: folderMetadata };
    const renderFolderFiles = vi.fn(() => <div>folder files</div>);
    const onToggleFolder = vi.fn();
    const onOpen = vi.fn();
    render(
      <SessionArtifactsCard
        artifacts={[folder]}
        selectedKey={undefined}
        onOpen={onOpen}
        renderFolderFiles={renderFolderFiles}
        onToggleFolder={onToggleFolder}
      />,
    );

    const row = screen.getByRole('button', { name: 'Site' });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('folder files')).not.toBeInTheDocument();

    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('folder files')).toBeInTheDocument();
    expect(renderFolderFiles).toHaveBeenCalledWith(folder);
    expect(onToggleFolder).toHaveBeenCalledWith(folder);
    // Expanding previews the entry file; collapsing does not close or reopen it.
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(folder);

    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('folder files')).not.toBeInTheDocument();
  });

  it('opens a folder row like a file when the host gives no way to list its files', () => {
    const folder: Artifact = { ...artifact('folder-1', 'Site'), filesMetadata: folderMetadata };
    const onOpen = vi.fn();
    render(<SessionArtifactsCard artifacts={[folder]} selectedKey={undefined} onOpen={onOpen} />);

    const row = screen.getByRole('button', { name: 'Site' });
    expect(row).not.toHaveAttribute('aria-expanded');
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledWith(folder);
  });

  it('shows an empty state without rows', () => {
    render(<SessionArtifactsCard artifacts={[]} selectedKey={undefined} onOpen={vi.fn()} />);
    expect(screen.getByText('No saved artifacts yet')).toBeInTheDocument();
  });

  it('lists sandbox output files above saved artifacts', () => {
    render(
      <SessionArtifactsCard
        artifacts={artifacts.slice(0, 1)}
        selectedKey={undefined}
        onOpen={vi.fn()}
        outputFiles={[
          { name: 'report.csv', path: '/tmp/report.csv', turnId: 't1' },
          { name: 'notes.txt', path: '/tmp/notes.txt', turnId: 't1' },
        ]}
      />,
    );

    expect(screen.getByRole('region', { name: 'Outputs' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Saved artifacts' })).toBeInTheDocument();
    expect(screen.getByText('report.csv')).toBeInTheDocument();
    expect(screen.getByText('notes.txt')).toBeInTheDocument();
  });

  it('opens an output file on row click', () => {
    const onOpenOutput = vi.fn();
    render(
      <SessionArtifactsCard
        artifacts={[]}
        selectedKey={undefined}
        onOpen={vi.fn()}
        outputFiles={[{ name: 'report.csv', path: '/tmp/report.csv', turnId: 't1' }]}
        onOpenOutput={onOpenOutput}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'report.csv' }));
    expect(onOpenOutput).toHaveBeenCalledWith({ name: 'report.csv', path: '/tmp/report.csv', turnId: 't1' });
  });

  it('does not show a scroll arrow when the list fits', () => {
    render(<SessionArtifactsCard artifacts={artifacts.slice(0, 3)} selectedKey={undefined} onOpen={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
  });

  it('collapses and expands accordion sections from the outside headers', () => {
    render(
      <SessionArtifactsCard
        artifacts={artifacts.slice(0, 1)}
        selectedKey={undefined}
        onOpen={vi.fn()}
        outputFiles={[{ name: 'report.csv', path: '/tmp/report.csv', turnId: 't1' }]}
      />,
    );

    expect(screen.getByRole('region', { name: 'Outputs' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Outputs' }));
    expect(screen.queryByRole('region', { name: 'Outputs' })).not.toBeInTheDocument();
    expect(screen.queryByText('report.csv')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Outputs' }));
    expect(screen.getByRole('region', { name: 'Outputs' })).toBeInTheDocument();
    expect(screen.getByText('report.csv')).toBeInTheDocument();
  });

  it('opens an artifact on row click and marks the selected one', () => {
    const onOpen = vi.fn();
    const selected = artifacts[1];
    if (selected === undefined) throw new Error('missing fixture');
    render(<SessionArtifactsCard artifacts={artifacts} selectedKey={artifactPreviewKey(selected)} onOpen={onOpen} />);

    fireEvent.click(screen.getByRole('button', { name: 'a.png' }));
    expect(onOpen).toHaveBeenCalledWith(artifacts[0]);
    expect(screen.getByRole('button', { name: 'b.html' }).parentElement).toHaveClass('bg-secondary-button-hover');
  });

  it('shows a hover-only share button that opens the share popup', async () => {
    const first = artifacts[0];
    if (first === undefined) throw new Error('missing fixture');
    render(
      <WithShareAccess>
        <SessionArtifactsCard artifacts={[first]} selectedKey={undefined} onOpen={vi.fn()} />
      </WithShareAccess>,
    );

    fireEvent.click(await screen.findByRole('button', { name: `Share ${first.name}` }));
    expect(await screen.findByText(`Share "${first.name}"`)).toBeInTheDocument();
  });

  it('hides the share control when shareEnabled is false', () => {
    const first = artifacts[0];
    if (first === undefined) throw new Error('missing fixture');
    render(
      <WithShareAccess>
        <SessionArtifactsCard artifacts={[first]} selectedKey={undefined} onOpen={vi.fn()} shareEnabled={false} />
      </WithShareAccess>,
    );

    expect(screen.queryByRole('button', { name: `Share ${first.name}` })).not.toBeInTheDocument();
  });

  it('hides the share control when artifact sharing is unavailable', () => {
    const first = artifacts[0];
    if (first === undefined) throw new Error('missing fixture');
    render(
      <WithShareAccess accessPort={false}>
        <SessionArtifactsCard artifacts={[first]} selectedKey={undefined} onOpen={vi.fn()} />
      </WithShareAccess>,
    );

    expect(screen.queryByRole('button', { name: `Share ${first.name}` })).not.toBeInTheDocument();
  });

  it('shares only artifacts the viewer owns or can manage', async () => {
    const [owned, managed, other] = [
      artifact('id-owned', 'owned.png'),
      { ...artifact('id-managed', 'managed.png'), createdBySubject: { ...subject, subjectId: 'user-2' } },
      { ...artifact('id-other', 'other.png'), createdBySubject: { ...subject, subjectId: 'user-3' } },
    ];
    render(
      <WithShareAccess manageIds={['id-managed']}>
        <SessionArtifactsCard artifacts={[owned, managed, other]} selectedKey={undefined} onOpen={vi.fn()} />
      </WithShareAccess>,
    );

    expect(await screen.findByRole('button', { name: 'Share managed.png' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Share owned.png' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share other.png' })).not.toBeInTheDocument();
  });
});
