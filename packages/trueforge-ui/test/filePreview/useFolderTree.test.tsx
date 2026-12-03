// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useFolderTree } from '@/filePreview/useFolderTree.js';
import { createServerQueryClient, ServerQueryClientContext } from '@/server/queryClient.js';
import type { ArtifactFile } from '@/server/types.js';

const dataDir: ArtifactFile = { path: 'data/', isDir: true, size: null, lastModified: null };
const indexFile: ArtifactFile = { path: 'index.html', isDir: false, size: 10, lastModified: null };
const csvFile: ArtifactFile = { path: 'data/a.csv', isDir: false, size: 3, lastModified: null };

function listByPath(path: string): Promise<ArtifactFile[]> {
  return Promise.resolve(path === '' ? [dataDir, indexFile] : [csvFile]);
}

describe('useFolderTree', () => {
  it('loads the top level on mount', async () => {
    const list = vi.fn(listByPath);
    const { result } = renderHook(() => useFolderTree({ cacheKey: 'a1@v1', list }));

    expect(result.current.levels['']).toEqual({ status: 'loading' });
    await waitFor(() => expect(result.current.levels['']).toEqual({ status: 'ready', entries: [dataDir, indexFile] }));
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith('');
  });

  it('loads a subfolder on first expand and keeps it when collapsed', async () => {
    const list = vi.fn(listByPath);
    const { result } = renderHook(() => useFolderTree({ cacheKey: 'a1@v1', list }));
    await waitFor(() => expect(result.current.levels['']?.status).toBe('ready'));

    act(() => result.current.toggle('data/'));
    expect(result.current.expanded.has('data/')).toBe(true);
    await waitFor(() => expect(result.current.levels['data/']).toEqual({ status: 'ready', entries: [csvFile] }));

    act(() => result.current.toggle('data/'));
    expect(result.current.expanded.has('data/')).toBe(false);
    act(() => result.current.toggle('data/'));
    expect(result.current.expanded.has('data/')).toBe(true);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('reports a failed level and retries it on the next expand', async () => {
    const list = vi
      .fn<(path: string) => Promise<ArtifactFile[]>>()
      .mockImplementationOnce(listByPath)
      .mockRejectedValueOnce(new Error('boom'))
      .mockImplementation(listByPath);
    const { result } = renderHook(() => useFolderTree({ cacheKey: 'a1@v1', list }));
    await waitFor(() => expect(result.current.levels['']?.status).toBe('ready'));

    act(() => result.current.toggle('data/'));
    await waitFor(() =>
      expect(result.current.levels['data/']).toEqual({ status: 'error', message: "Couldn't load these files." }),
    );

    act(() => result.current.toggle('data/'));
    act(() => result.current.toggle('data/'));
    await waitFor(() => expect(result.current.levels['data/']?.status).toBe('ready'));
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('explains a refused listing with the access message', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), { statusCode: 403 });
    const list = vi
      .fn<(path: string) => Promise<ArtifactFile[]>>()
      .mockImplementationOnce(listByPath)
      .mockRejectedValueOnce(forbidden);
    const { result } = renderHook(() => useFolderTree({ cacheKey: 'a1@v1', list }));
    await waitFor(() => expect(result.current.levels['']?.status).toBe('ready'));

    act(() => result.current.toggle('data/'));
    await waitFor(() =>
      expect(result.current.levels['data/']).toEqual({
        status: 'error',
        message: "You don't have access to open this artifact.",
      }),
    );
  });

  it('opens the folders above the reveal path and lists them from the start', async () => {
    const list = vi.fn(listByPath);
    const { result } = renderHook(() => useFolderTree({ cacheKey: 'a1@v1', list, revealPath: 'data/a.csv' }));

    expect(result.current.expanded.has('data/')).toBe(true);
    await waitFor(() => expect(result.current.levels['data/']).toEqual({ status: 'ready', entries: [csvFile] }));
    expect(list).toHaveBeenCalledWith('');
    expect(list).toHaveBeenCalledWith('data/');
  });

  it('reuses cached listings when the folder is opened again, but not for another version', async () => {
    const queryClient = createServerQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ServerQueryClientContext.Provider value={queryClient}>{children}</ServerQueryClientContext.Provider>
    );
    const list = vi.fn(listByPath);

    const first = renderHook(() => useFolderTree({ cacheKey: 'a1@v1', list }), { wrapper });
    await waitFor(() => expect(first.result.current.levels['']?.status).toBe('ready'));
    first.unmount();

    const second = renderHook(() => useFolderTree({ cacheKey: 'a1@v1', list }), { wrapper });
    expect(second.result.current.levels['']).toEqual({ status: 'ready', entries: [dataDir, indexFile] });
    await waitFor(() => expect(second.result.current.levels['']?.status).toBe('ready'));
    expect(list).toHaveBeenCalledTimes(1);

    const newVersion = renderHook(() => useFolderTree({ cacheKey: 'a1@v2', list }), { wrapper });
    expect(newVersion.result.current.levels['']).toEqual({ status: 'loading' });
    await waitFor(() => expect(newVersion.result.current.levels['']?.status).toBe('ready'));
    expect(list).toHaveBeenCalledTimes(2);
  });
});
