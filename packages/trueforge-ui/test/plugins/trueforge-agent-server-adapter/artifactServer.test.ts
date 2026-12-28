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

const modified = new Date('2024-01-03T00:00:00.000Z');
const htmlFile = {
  path: 'index.html',
  isDir: false,
  signedUrl: 'https://s3.test/index.html',
  sizeBytes: 10,
  lastModified: modified,
};
const dataDir = { path: 'data/', isDir: true, signedUrl: null, sizeBytes: null, lastModified: null };
const csvFile = {
  path: 'data/a.csv',
  isDir: false,
  signedUrl: 'https://s3.test/a.csv',
  sizeBytes: 3,
  lastModified: modified,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

// Under jsdom, `Response.blob()` can return a Blob without `.text()` depending on the Node version, so the stubbed
// download hands back one known Blob and tests compare it by identity.
function stubDownload() {
  const bytes = new Blob(['file bytes']);
  const download = vi.fn(async () => ({ ok: true, status: 200, blob: async () => bytes }));
  vi.stubGlobal('fetch', download);
  return { bytes, download };
}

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
      data: [{ ...sdkArtifact, filesMetadata: { isDir: true, sizeBytes: 10, entryPoint: 'index.html' } }],
      response: { pagination: { limit: 25 } },
    }));
    const page = await createArtifactServer(mockClient({ list })).listArtifacts();

    expect(page.data[0]?.filesMetadata.isDir).toBe(true);
  });

  it('gets one artifact with its files metadata', async () => {
    const get = vi.fn(async () => ({
      data: { ...sdkArtifact, filesMetadata: { isDir: true, sizeBytes: 10, entryPoint: 'index.html' } },
    }));
    const artifact = await createArtifactServer(mockClient({ get })).getArtifact({ id: 'a1' });

    expect(get).toHaveBeenCalledWith('a1');
    expect(artifact).toEqual({
      id: 'a1',
      name: 'Q4 brief',
      createdBySubject,
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-02T00:00:00.000Z',
      filesMetadata: { isDir: true, sizeBytes: 10, entryPoint: 'index.html' },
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

  it('lists one folder level with sizes and modified times, without exposing download urls', async () => {
    const listFiles = vi.fn(async () => ({ data: [dataDir, htmlFile] }));
    const server = createArtifactServer(mockClient({ listFiles }));

    await expect(server.listArtifactFiles({ id: 'a1' })).resolves.toEqual([
      { path: 'data/', isDir: true, size: null, lastModified: null },
      { path: 'index.html', isDir: false, size: 10, lastModified: '2024-01-03T00:00:00.000Z' },
    ]);
    expect(listFiles).toHaveBeenCalledWith('a1', {});

    await server.listArtifactFiles({ id: 'a1', path: 'data/' });
    expect(listFiles).toHaveBeenLastCalledWith('a1', { path: 'data/' });
  });

  it('reads a top-level file by listing the folder and fetching its download url', async () => {
    const listFiles = vi.fn(async () => ({ data: [dataDir, htmlFile] }));
    const { bytes, download } = stubDownload();

    const blob = await createArtifactServer(mockClient({ listFiles })).readArtifactFile({
      id: 'a1',
      path: 'index.html',
    });

    expect(listFiles).toHaveBeenCalledWith('a1', {});
    expect(download).toHaveBeenCalledWith('https://s3.test/index.html');
    expect(blob).toBe(bytes);
  });

  it('reads a nested file by listing its parent folder', async () => {
    const listFiles = vi.fn(async () => ({ data: [csvFile] }));
    const { bytes, download } = stubDownload();

    const blob = await createArtifactServer(mockClient({ listFiles })).readArtifactFile({
      id: 'a1',
      path: 'data/a.csv',
    });

    expect(listFiles).toHaveBeenCalledWith('a1', { path: 'data/' });
    expect(download).toHaveBeenCalledWith('https://s3.test/a.csv');
    expect(blob).toBe(bytes);
  });

  it('reads the only top-level file of a single-file artifact without fetching its details', async () => {
    const get = vi.fn(async () => ({ data: sdkArtifact }));
    const listFiles = vi.fn(async () => ({ data: [htmlFile] }));
    const { bytes, download } = stubDownload();

    const blob = await createArtifactServer(mockClient({ get, listFiles })).readArtifactFile({ id: 'a1' });

    expect(get).not.toHaveBeenCalled();
    expect(listFiles).toHaveBeenCalledOnce();
    expect(listFiles).toHaveBeenCalledWith('a1', {});
    expect(download).toHaveBeenCalledWith('https://s3.test/index.html');
    expect(blob).toBe(bytes);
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
});
