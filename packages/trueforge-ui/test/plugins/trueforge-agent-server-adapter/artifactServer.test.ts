import { afterEach, describe, expect, it, vi } from 'vitest';

import { createArtifactServer } from '@/plugins/trueforge-agent-server-adapter/artifactServer.js';
import type { TrueForge } from '@truefoundry/trueforge-sdk';

const createdBySubject = {
  subjectId: 'user-1',
  subjectType: 'user' as const,
  subjectDisplayName: 'alice@example.com',
};

const sdkArtifact = {
  id: 'a1',
  name: 'Q4 brief',
  createdBySubject,
  createdAt: new Date('2024-01-01T00:00:00.000Z'),
  updatedAt: new Date('2024-01-02T00:00:00.000Z'),
  filesMetadata: { isDir: false, sizeBytes: 10, entryPoint: 'index.html' },
};

const uiFilesMetadata = { isDir: false, sizeBytes: 10, entryPoint: 'index.html' };

function mockClient({
  list = vi.fn(),
  get = vi.fn(),
  listFiles = vi.fn(),
  update = vi.fn(),
  listSessionArtifacts = vi.fn(),
}: {
  list?: ReturnType<typeof vi.fn>;
  get?: ReturnType<typeof vi.fn>;
  listFiles?: ReturnType<typeof vi.fn>;
  update?: ReturnType<typeof vi.fn>;
  listSessionArtifacts?: ReturnType<typeof vi.fn>;
}) {
  return {
    artifacts: { list, get, listFiles, update },
    sessions: { listArtifacts: listSessionArtifacts },
  } as unknown as TrueForge;
}

const htmlFile = { path: 'index.html', isDir: false, s3Url: 'https://s3.test/index.html', fileSize: 10 };
const dataDir = { path: 'data/', isDir: true, s3Url: null, fileSize: null };
const csvFile = { path: 'data/a.csv', isDir: false, s3Url: 'https://s3.test/a.csv', fileSize: 3 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createArtifactServer', () => {
  it('lists artifacts with paging tokens and forwards the name search', async () => {
    const list = vi.fn(async () => ({
      data: [sdkArtifact],
      response: { pagination: { limit: 10, nextPageToken: 'next-1' } },
    }));
    const server = createArtifactServer(mockClient({ list }));

    const page = await server.listArtifacts({ limit: 10, pageToken: 'p1', name: 'brief' });

    expect(list).toHaveBeenCalledWith({ limit: 10, pageToken: 'p1', name: 'brief' });
    expect(page.nextPageToken).toBe('next-1');
    expect(page.data).toEqual([
      {
        id: 'a1',
        name: 'Q4 brief',
        createdBySubject,
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-02T00:00:00.000Z',
        filesMetadata: uiFilesMetadata,
      },
    ]);
  });

  it('maps the folder flag from the list response', async () => {
    const list = vi.fn(async () => ({
      data: [{ ...sdkArtifact, filesMetadata: { isDir: true, sizeBytes: null, entryPoint: 'index.html' } }],
      response: { pagination: { limit: 25 } },
    }));
    const page = await createArtifactServer(mockClient({ list })).listArtifacts();

    expect(page.data[0]?.filesMetadata.isDir).toBe(true);
  });

  it('gets one artifact with its files metadata', async () => {
    const get = vi.fn(async () => ({
      data: { ...sdkArtifact, filesMetadata: { isDir: true, sizeBytes: null, entryPoint: 'index.html' } },
    }));
    const artifact = await createArtifactServer(mockClient({ get })).getArtifact({ id: 'a1' });

    expect(get).toHaveBeenCalledWith('a1');
    expect(artifact).toEqual({
      id: 'a1',
      name: 'Q4 brief',
      createdBySubject,
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-02T00:00:00.000Z',
      filesMetadata: { isDir: true, sizeBytes: null, entryPoint: 'index.html' },
    });
  });

  it('omits an empty name from the list request', async () => {
    const list = vi.fn(async () => ({ data: [], response: { pagination: { limit: 25 } } }));
    await createArtifactServer(mockClient({ list })).listArtifacts({ name: '' });
    expect(list).toHaveBeenCalledWith({});
  });

  it('lists a session’s artifacts and maps them to UI artifacts', async () => {
    const listSessionArtifacts = vi.fn(async () => ({ data: [sdkArtifact] }));
    const artifacts = await createArtifactServer(mockClient({ listSessionArtifacts })).listSessionArtifacts({
      sessionId: 's1',
    });

    expect(listSessionArtifacts).toHaveBeenCalledWith('s1');
    expect(artifacts).toEqual([
      {
        id: 'a1',
        name: 'Q4 brief',
        createdBySubject,
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-02T00:00:00.000Z',
        filesMetadata: uiFilesMetadata,
      },
    ]);
  });

  it('renames through the update route and maps the response', async () => {
    const update = vi.fn(async () => ({ data: { ...sdkArtifact, name: 'Renamed' } }));
    const renamed = await createArtifactServer(mockClient({ update })).updateArtifact({ id: 'a1', name: 'Renamed' });

    expect(update).toHaveBeenCalledWith('a1', { name: 'Renamed' });
    expect(renamed.name).toBe('Renamed');
    expect(renamed.updatedAt).toBe('2024-01-02T00:00:00.000Z');
  });

  it('lists one folder level without exposing download urls', async () => {
    const listFiles = vi.fn(async () => ({ data: [dataDir, htmlFile] }));
    const server = createArtifactServer(mockClient({ listFiles }));

    await expect(server.listArtifactFiles({ id: 'a1' })).resolves.toEqual([
      { path: 'data/', isDir: true, size: null },
      { path: 'index.html', isDir: false, size: 10 },
    ]);
    expect(listFiles).toHaveBeenCalledWith('a1', {});

    await server.listArtifactFiles({ id: 'a1', path: 'data/' });
    expect(listFiles).toHaveBeenLastCalledWith('a1', { path: 'data/' });
  });

  it('reads a top-level file by listing the folder and fetching its download url', async () => {
    const listFiles = vi.fn(async () => ({ data: [dataDir, htmlFile] }));
    const fetchFile = vi.fn(async () => new Response('<h1>hi</h1>'));
    vi.stubGlobal('fetch', fetchFile);

    const blob = await createArtifactServer(mockClient({ listFiles })).readArtifactFile({
      id: 'a1',
      path: 'index.html',
    });

    expect(listFiles).toHaveBeenCalledWith('a1', {});
    expect(fetchFile).toHaveBeenCalledWith('https://s3.test/index.html');
    await expect(blob.text()).resolves.toBe('<h1>hi</h1>');
  });

  it('reads a nested file by listing its parent folder', async () => {
    const listFiles = vi.fn(async () => ({ data: [csvFile] }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('1,2,3')),
    );

    const blob = await createArtifactServer(mockClient({ listFiles })).readArtifactFile({
      id: 'a1',
      path: 'data/a.csv',
    });

    expect(listFiles).toHaveBeenCalledWith('a1', { path: 'data/' });
    await expect(blob.text()).resolves.toBe('1,2,3');
  });

  it('reads the only top-level file of a single-file artifact without fetching its details', async () => {
    const get = vi.fn(async () => ({ data: sdkArtifact }));
    const listFiles = vi.fn(async () => ({ data: [htmlFile] }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('page')),
    );

    const blob = await createArtifactServer(mockClient({ get, listFiles })).readArtifactFile({ id: 'a1' });

    expect(get).not.toHaveBeenCalled();
    expect(listFiles).toHaveBeenCalledOnce();
    expect(listFiles).toHaveBeenCalledWith('a1', {});
    expect(fetch).toHaveBeenCalledWith('https://s3.test/index.html');
    await expect(blob.text()).resolves.toBe('page');
  });

  it('fails to read a single-file artifact that has no files yet', async () => {
    const listFiles = vi.fn(async () => ({ data: [] }));
    await expect(createArtifactServer(mockClient({ listFiles })).readArtifactFile({ id: 'a1' })).rejects.toThrow(
      'no files',
    );
  });

  it('fails to read without a path when the top level holds more than one file', async () => {
    const listFiles = vi.fn(async () => ({ data: [htmlFile, { ...htmlFile, path: 'style.css' }] }));
    await expect(createArtifactServer(mockClient({ listFiles })).readArtifactFile({ id: 'a1' })).rejects.toThrow(
      'more than one file',
    );
  });

  it('fails to read a path that is not a file in the listing', async () => {
    const listFiles = vi.fn(async () => ({ data: [dataDir] }));
    const server = createArtifactServer(mockClient({ listFiles }));

    await expect(server.readArtifactFile({ id: 'a1', path: 'missing.txt' })).rejects.toThrow('missing.txt');
    await expect(server.readArtifactFile({ id: 'a1', path: 'data/' })).rejects.toThrow('data/');
  });

  it('fails to read when the download is refused', async () => {
    const listFiles = vi.fn(async () => ({ data: [htmlFile] }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('denied', { status: 403 })),
    );

    await expect(
      createArtifactServer(mockClient({ listFiles })).readArtifactFile({ id: 'a1', path: 'index.html' }),
    ).rejects.toThrow('403');
  });

  it('rejects the routes the API does not have yet', async () => {
    const server = createArtifactServer(mockClient({}));
    await expect(server.deleteArtifact({ id: 'a1' })).rejects.toThrow('not available yet');
    await expect(server.readArtifactFile({ id: 'a1', path: 'index.html', version: 2 })).rejects.toThrow(
      'not available yet',
    );
  });
});
