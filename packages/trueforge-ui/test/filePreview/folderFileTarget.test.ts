import { describe, expect, it, vi } from 'vitest';

import type { FilePreviewFolder, SandboxFilePreviewTarget } from '@/filePreview/FilePreviewContext.js';
import { folderFileTarget, openFolderFilePath } from '@/filePreview/folderFileTarget.js';

function folderTarget(): { target: SandboxFilePreviewTarget; folder: FilePreviewFolder } {
  const folder: FilePreviewFolder = {
    list: () => Promise.resolve([]),
    loadFile: vi.fn(() => Promise.resolve(new Blob(['x']))),
    cacheKey: 'a1@v1',
    entryPoint: 'index.html',
  };
  const target: SandboxFilePreviewTarget = {
    name: 'Site',
    path: 'index.html',
    turnId: 'a1@v1',
    load: () => Promise.resolve(new Blob(['x'])),
    folder,
  };
  return { target, folder };
}

describe('folderFileTarget', () => {
  it('previews one file of the folder, named after the file and read by its path', async () => {
    const { target, folder } = folderTarget();
    const fileTarget = folderFileTarget({ target, folder, path: 'data/a.csv' });

    expect(fileTarget).toMatchObject({ name: 'a.csv', path: 'data/a.csv' });
    await fileTarget.load();
    expect(folder.loadFile).toHaveBeenCalledWith('data/a.csv');
  });
});

describe('openFolderFilePath', () => {
  it('returns the path of a file opened from the folder under the same turn id', () => {
    const { target, folder } = folderTarget();
    const fileTarget = folderFileTarget({ target, folder, path: 'data/a.csv' });

    expect(openFolderFilePath({ target: fileTarget, folderTurnId: 'a1@v1' })).toBe('data/a.csv');
  });

  it('returns null for a file of another folder or another version of the folder', () => {
    const { target, folder } = folderTarget();
    const fileTarget = folderFileTarget({ target, folder, path: 'data/a.csv' });

    expect(openFolderFilePath({ target: fileTarget, folderTurnId: 'a2@v1' })).toBeNull();
    expect(openFolderFilePath({ target: fileTarget, folderTurnId: 'a1@v2' })).toBeNull();
  });

  it('returns null for the folder preview itself and when nothing is open', () => {
    const { target } = folderTarget();

    expect(openFolderFilePath({ target, folderTurnId: 'a1@v1' })).toBeNull();
    expect(openFolderFilePath({ target: null, folderTurnId: 'a1@v1' })).toBeNull();
  });
});
