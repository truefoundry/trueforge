// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FilePreviewFolderBrowser } from '@/atoms/FilePreviewFolderBrowser.js';
import type { FolderTree } from '@/filePreview/useFolderTree.js';
import type { ArtifactFile } from '@/server/types.js';

const dataDir: ArtifactFile = { path: 'data/', isDir: true, size: null, lastModified: null };
const indexFile: ArtifactFile = {
  path: 'index.html',
  isDir: false,
  size: 1536,
  lastModified: '2024-01-03T10:30:00.000Z',
};
const csvFile: ArtifactFile = { path: 'data/a.csv', isDir: false, size: 3, lastModified: null };

function tree(overrides: Partial<FolderTree> = {}): FolderTree {
  return {
    levels: { '': { status: 'ready', entries: [dataDir, indexFile] } },
    expanded: new Set(),
    toggle: vi.fn(),
    ...overrides,
  };
}

describe('FilePreviewFolderBrowser', () => {
  it('lists the top level with folder names stripped of the trailing slash', () => {
    render(<FilePreviewFolderBrowser tree={tree()} selectedPath={null} onSelect={vi.fn()} />);

    expect(screen.getByRole('button', { name: /^data$/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /index\.html/ })).toBeInTheDocument();
    expect(screen.getByText('1.50 KB')).toBeInTheDocument();
  });

  it('selects a file and marks the selected one', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<FilePreviewFolderBrowser tree={tree()} selectedPath={null} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: /index\.html/ }));
    expect(onSelect).toHaveBeenCalledWith('index.html');
    expect(screen.getByRole('button', { name: /index\.html/ })).not.toHaveAttribute('aria-current');

    rerender(<FilePreviewFolderBrowser tree={tree()} selectedPath="index.html" onSelect={onSelect} />);
    expect(screen.getByRole('button', { name: /index\.html/ })).toHaveAttribute('aria-current', 'true');
  });

  it('toggles a folder instead of selecting it and shows its children when expanded', () => {
    const toggle = vi.fn();
    const onSelect = vi.fn();
    const { rerender } = render(
      <FilePreviewFolderBrowser tree={tree({ toggle })} selectedPath={null} onSelect={onSelect} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^data$/ }));
    expect(toggle).toHaveBeenCalledWith('data/');
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /a\.csv/ })).not.toBeInTheDocument();

    rerender(
      <FilePreviewFolderBrowser
        tree={tree({
          toggle,
          expanded: new Set(['data/']),
          levels: {
            '': { status: 'ready', entries: [dataDir, indexFile] },
            'data/': { status: 'ready', entries: [csvFile] },
          },
        })}
        selectedPath={null}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByRole('button', { name: /^data$/ })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: /a\.csv/ }));
    expect(onSelect).toHaveBeenCalledWith('data/a.csv');
  });

  it('shows loading, empty and error states per level', () => {
    const { rerender } = render(
      <FilePreviewFolderBrowser
        tree={tree({ levels: { '': { status: 'loading' } } })}
        selectedPath={null}
        onSelect={vi.fn()}
      />,
    );
    const loading = screen.getByRole('status', { name: 'Loading files' });
    expect(loading.querySelector('.animate-pulse')).not.toBeNull();

    rerender(
      <FilePreviewFolderBrowser
        tree={tree({ levels: { '': { status: 'ready', entries: [] } } })}
        selectedPath={null}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('This folder is empty.')).toBeInTheDocument();

    rerender(
      <FilePreviewFolderBrowser
        tree={tree({ levels: { '': { status: 'error', message: "Couldn't load these files." } } })}
        selectedPath={null}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("Couldn't load these files.")).toBeInTheDocument();

    rerender(
      <FilePreviewFolderBrowser
        tree={tree({
          expanded: new Set(['data/']),
          levels: {
            '': { status: 'ready', entries: [dataDir] },
            'data/': { status: 'error', message: "You don't have access to open this artifact." },
          },
        })}
        selectedPath={null}
        onSelect={vi.fn()}
      />,
    );
    const folderRow = screen.getByRole('button', { name: /^data$/ }).closest('li');
    if (folderRow == null) throw new Error('Expected the folder row to render in a list item');
    expect(within(folderRow).getByText("You don't have access to open this artifact.")).toBeInTheDocument();
  });

  it('gives a file its modified time as a tooltip when it has one', () => {
    render(<FilePreviewFolderBrowser tree={tree()} selectedPath={null} onSelect={vi.fn()} />);

    expect(screen.getByRole('button', { name: /index\.html/ })).toHaveAttribute(
      'title',
      expect.stringMatching(/^Modified .*2024/),
    );
    expect(screen.getByRole('button', { name: /^data$/ })).not.toHaveAttribute('title');
  });
});
