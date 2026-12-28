import { describe, expect, it, vi } from 'vitest';

import {
  artifactPreviewKey,
  artifactPreviewTarget,
  artifactType,
  folderIdsWithOpenFile,
  selectedArtifactKey,
} from '@/atoms/artifacts/artifactDisplay.js';
import type { Artifact } from '@/server/types.js';

import { createMockArtifactServer } from '../../server/mockServer.js';

const subject = { subjectId: 'user-1', subjectType: 'user', subjectDisplayName: 'alice' } as const;

function artifact({ isDir = false, ...overrides }: Partial<Artifact> & { isDir?: boolean } = {}): Artifact {
  return {
    id: 'a1',
    name: 'Dummy HTML CSS JS',
    createdBySubject: subject,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-02T00:00:00.000Z',
    filesMetadata: { isDir, sizeBytes: 10, entryPoint: 'index.html' },
    ...overrides,
  };
}

describe('artifactType', () => {
  it('labels a folder artifact as a folder whatever its name looks like', () => {
    expect(artifactType({ name: 'report.pdf', isDir: true })).toEqual({ label: 'Folder', icon: 'folder' });
    expect(artifactType({ name: 'Dummy HTML CSS JS', isDir: true })).toEqual({ label: 'Folder', icon: 'folder' });
  });

  it('keeps deriving file types from the extension', () => {
    expect(artifactType({ name: 'chart.png', isDir: false })).toEqual({ label: 'Image', icon: 'image' });
    expect(artifactType({ name: 'rows.csv', isDir: false })).toEqual({ label: 'Table', icon: 'file-spreadsheet' });
    expect(artifactType({ name: 'q3.xlsx', isDir: false })).toEqual({ label: 'Spreadsheet', icon: 'file-spreadsheet' });
    expect(artifactType({ name: 'brief.docx', isDir: false })).toEqual({ label: 'Document', icon: 'file-text' });
    expect(artifactType({ name: 'data.json', isDir: false })).toEqual({ label: 'Json', icon: 'file-code' });
    expect(artifactType({ name: 'run.ipynb', isDir: false })).toEqual({ label: 'Notebook', icon: 'file-code' });
    expect(artifactType({ name: 'flow.mmd', isDir: false })).toEqual({ label: 'Diagram', icon: 'file-code' });
    expect(artifactType({ name: 'clip.mp3', isDir: false })).toEqual({ label: 'Audio', icon: 'file-audio' });
    expect(artifactType({ name: 'demo.mp4', isDir: false })).toEqual({ label: 'Video', icon: 'file-video' });
    expect(artifactType({ name: 'diagram.svg', isDir: false })).toEqual({ label: 'Svg', icon: 'image' });
    expect(artifactType({ name: 'notes', isDir: false })).toEqual({ label: 'File', icon: 'file' });
  });
});

describe('artifactPreviewTarget', () => {
  it('previews a single-file artifact through its entry file', async () => {
    const readArtifactFile = vi.fn(async () => new Blob(['x']));
    const target = artifactPreviewTarget({
      artifact: artifact({ isDir: false }),
      artifactServer: createMockArtifactServer({ readArtifactFile }),
    });

    // The entry file's extension, not the artifact name, decides how the preview renders.
    expect(target).toMatchObject({ name: 'Dummy HTML CSS JS', path: 'index.html' });
    expect(target.folder).toBeUndefined();
    await target.load();
    expect(readArtifactFile).toHaveBeenCalledWith({ id: 'a1' });
  });

  it('gives a folder artifact a folder source that lists and reads by path', async () => {
    const listArtifactFiles = vi.fn(async () => [{ path: 'index.html', isDir: false, size: 10, lastModified: null }]);
    const readArtifactFile = vi.fn(async () => new Blob(['x']));
    const target = artifactPreviewTarget({
      artifact: artifact({ isDir: true }),
      artifactServer: createMockArtifactServer({ listArtifactFiles, readArtifactFile }),
    });

    expect(target.folder).toBeDefined();
    expect(target.folder?.entryPoint).toBe('index.html');
    await expect(target.folder?.list('')).resolves.toEqual([
      { path: 'index.html', isDir: false, size: 10, lastModified: null },
    ]);
    expect(listArtifactFiles).toHaveBeenCalledWith({ id: 'a1', path: '' });

    await target.folder?.loadFile('data/a.csv');
    expect(readArtifactFile).toHaveBeenCalledWith({ id: 'a1', path: 'data/a.csv' });
  });

  it('reads the entry file by path for a folder artifact, which has no single file', async () => {
    const readArtifactFile = vi.fn(async () => new Blob(['x']));
    const target = artifactPreviewTarget({
      artifact: artifact({ isDir: true }),
      artifactServer: createMockArtifactServer({ readArtifactFile }),
    });

    await target.load();
    expect(readArtifactFile).toHaveBeenCalledWith({ id: 'a1', path: 'index.html' });
  });
});

describe('artifactPreviewTarget with a file path', () => {
  it('previews just that file of a folder artifact, named after the file', async () => {
    const readArtifactFile = vi.fn(async () => new Blob(['x']));
    const target = artifactPreviewTarget({
      artifact: artifact({ isDir: true }),
      artifactServer: createMockArtifactServer({ readArtifactFile }),
      filePath: 'data/a.csv',
    });

    expect(target).toMatchObject({ name: 'a.csv', path: 'data/a.csv' });
    expect(target.folder).toBeUndefined();
    await target.load();
    expect(readArtifactFile).toHaveBeenCalledWith({ id: 'a1', path: 'data/a.csv' });
  });

  it('ignores the file path for a single-file artifact', () => {
    const target = artifactPreviewTarget({
      artifact: artifact({ isDir: false }),
      artifactServer: createMockArtifactServer(),
      filePath: 'data/a.csv',
    });

    expect(target.name).toBe('Dummy HTML CSS JS');
    expect(target.folder).toBeUndefined();
  });
});

describe('selectedArtifactKey / folderIdsWithOpenFile', () => {
  it('selects a file artifact by preview key and leaves folders closed', () => {
    const file = artifact({ isDir: false, id: 'file-1', name: 'notes.md' });
    const target = artifactPreviewTarget({
      artifact: file,
      artifactServer: createMockArtifactServer(),
    });

    expect(selectedArtifactKey({ target, artifacts: [file] })).toBe(artifactPreviewKey(file));
    expect(folderIdsWithOpenFile({ target, artifacts: [file] }).size).toBe(0);
  });

  it('leaves the folder row unselected and marks its id when a nested file is open', () => {
    const folder = artifact({ isDir: true, id: 'folder-1' });
    const target = artifactPreviewTarget({
      artifact: folder,
      artifactServer: createMockArtifactServer(),
      filePath: 'index.html',
    });

    expect(selectedArtifactKey({ target, artifacts: [folder] })).toBeUndefined();
    expect([...folderIdsWithOpenFile({ target, artifacts: [folder] })]).toEqual(['folder-1']);
  });
});
