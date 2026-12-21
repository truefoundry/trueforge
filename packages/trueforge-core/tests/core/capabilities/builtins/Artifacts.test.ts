import type { IArtifactsProvider, UpdatedArtifact } from '../../../../src/core/artifacts/ArtifactsProvider';
import {
  artifacts,
  LIST_ARTIFACTS_TOOL_NAME,
  PULL_ARTIFACT_TOOL_NAME,
  PUSH_ARTIFACT_TOOL_NAME,
  UPDATE_ARTIFACT_TOOL_NAME,
} from '../../../../src/core/capabilities/builtins/Artifacts';
import { MAX_ATTACHED_ARTIFACTS } from '../../../../src/core/events/schema';
import type {
  ArtifactDirMetadata,
  ArtifactDownloadRequest,
  ArtifactDownloadResult,
  ArtifactUploadRequest,
  ArtifactUploadResult,
} from '../../../../src/core/sandbox/artifacts/artifactTransfer';
import { ArtifactTransferError, type ArtifactTransferRun } from '../../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger } from '../../harnessMocks';

const mockMetrics = {
  recordArtifactOperation: jest.fn(),
};

jest.mock('../../../../src/core/observability/operationMetrics', () => ({
  ...jest.requireActual('../../../../src/core/observability/operationMetrics'),
  getOperationMetrics: () => mockMetrics,
}));

const SANDBOX_INFO = { sandbox_id: 'v1:test:raw-1' };
const BASE_PATH = '/home/trueforge/report';
const FILES = [
  { relative_path: 'index.html', size_bytes: 5, sha256_b64: 'aaa=' },
  { relative_path: 'img/chart.png', size_bytes: 3, sha256_b64: 'bbb=' },
];

type CreateVersionInput = Parameters<IArtifactsProvider['createVersion']>[0];
type ArtifactWithAccess = Awaited<ReturnType<IArtifactsProvider['getArtifactWithAccess']>>;
type StoredObjects = Awaited<ReturnType<IArtifactsProvider['objectStore']['listObjects']>>;
type ListArtifactsCall = Parameters<IArtifactsProvider['listArtifacts']>[0];
type ListResult = Awaited<ReturnType<IArtifactsProvider['listArtifacts']>>;
type UpdateCall = Parameters<IArtifactsProvider['updateArtifact']>[0];

const UPDATED: UpdatedArtifact = {
  id: 'art-1',
  name: 'Report',
  created_by_subject: { subject_id: 'u1', subject_type: 'user', subject_display_name: 'User' },
  files_metadata: { is_dir: true, size_bytes: 8, entry_point: 'index.html' },
  created_at: '2026-11-26T00:00:00.000Z',
  updated_at: '2026-11-27T00:00:00.000Z',
};

const LAST_MODIFIED = '2026-01-01T00:00:00.000Z';

const storedFiles = (prefix: string, files = FILES): Extract<StoredObjects[number], { is_dir: false }>[] =>
  files.map(f => ({
    is_dir: false,
    relative_path: `${prefix}${f.relative_path}`,
    size_bytes: f.size_bytes,
    last_modified: LAST_MODIFIED,
  }));

const LATEST_FILE_METADATA = { entry_point: 'index.html', total_bytes: 8, root_path: 'artifacts/t1/art-1/p1' };

function run<T>(result: T): Promise<ArtifactTransferRun<T>> {
  return Promise.resolve({ result, sandboxInfo: SANDBOX_INFO, sandboxCreated: false });
}

function setup(
  options: {
    metadata?: ArtifactDirMetadata;
    gatherError?: Error;
    uploaded?: ArtifactUploadResult;
    downloaded?: ArtifactDownloadResult;
    stored?: (prefix: string) => StoredObjects;
    existing?: ArtifactWithAccess;
    existingError?: Error;
    listed?: ListResult;
    listError?: Error;
    updated?: UpdatedArtifact | undefined;
    updateError?: Error;
  } = {},
) {
  const updateArtifact = jest.fn((input: UpdateCall): Promise<UpdatedArtifact | undefined> =>
    options.updateError === undefined
      ? Promise.resolve('updated' in options ? options.updated : { ...UPDATED, name: input.name })
      : Promise.reject(options.updateError),
  );
  const listArtifacts = jest.fn((_input: ListArtifactsCall): Promise<ListResult> =>
    options.listError === undefined
      ? Promise.resolve(options.listed ?? { ok: true, page: { artifacts: [], next_page_token: null } })
      : Promise.reject(options.listError),
  );
  const uploadRequests: ArtifactUploadRequest[] = [];
  const downloadRequests: { artifactId: string; request: ArtifactDownloadRequest }[] = [];
  const createdVersions: CreateVersionInput[] = [];
  const listedPrefixes: string[] = [];
  const gatherArtifactDirMetadata = jest.fn((_dir: string) =>
    options.gatherError === undefined
      ? run(options.metadata ?? { success: true, exit_code: 0, error: null, base_path: BASE_PATH, files: FILES })
      : Promise.reject(options.gatherError),
  );
  const provider: IArtifactsProvider = {
    tenantId: 't1',
    getArtifactWithAccess: () =>
      options.existingError === undefined
        ? Promise.resolve(
            'existing' in options
              ? options.existing
              : { name: 'Report', access: 'write', latest_file_metadata: LATEST_FILE_METADATA },
          )
        : Promise.reject(options.existingError),
    listArtifacts,
    createVersion: input => {
      createdVersions.push(input);
      return Promise.resolve({ version: input.name === null ? 2 : 1 });
    },
    updateArtifact,
    objectStore: {
      presignPut: input =>
        Promise.resolve({ url: `https://s3.test/${input.relative_path}`, headers: { 'content-length': '1' } }),
      presignGet: ({ relative_path }) => Promise.resolve(`https://s3.test/${relative_path}`),
      listObjects: ({ prefix }) => {
        listedPrefixes.push(prefix);
        return Promise.resolve((options.stored ?? storedFiles)(prefix));
      },
      deleteObjects: () => Promise.reject(new Error('unused')),
    },
    limits: { max_files: 25, max_total_bytes: 1000 },
  };
  const [toolSet] =
    artifacts({
      provider,
      sandbox: {
        gatherArtifactDirMetadata,
        uploadArtifactFiles: ({ request }) => {
          uploadRequests.push(request);
          return run(options.uploaded ?? { success: true, exit_code: 0, files: [] });
        },
        downloadArtifactFiles: ({ artifactId, request }) => {
          downloadRequests.push({ artifactId, request });
          return run(
            options.downloaded ?? {
              success: true,
              exit_code: 0,
              base_path: `artifacts/downloads/${artifactId}`,
              files: [],
            },
          );
        },
      },
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
    }).systemToolSets ?? [];
  const callTool = async (name: string, args: Record<string, unknown>) => {
    if (toolSet === undefined) {
      throw new Error('artifacts tool set missing');
    }
    const response = await toolSet.callTool({ name, arguments: args });
    if (!('result' in response)) {
      throw new Error('expected a tool result');
    }
    const [content] = response.result.content;
    return {
      sandboxInfo: response.sandboxInfo,
      sandboxCreated: response.sandboxCreated,
      isError: response.result.isError === true,
      body: JSON.parse(content?.type === 'text' ? content.text : '{}') as Record<string, unknown>,
    };
  };
  return {
    call: (args: Record<string, unknown>) => callTool(PUSH_ARTIFACT_TOOL_NAME, args),
    pull: (args: Record<string, unknown>) => callTool(PULL_ARTIFACT_TOOL_NAME, args),
    list: (args: Record<string, unknown>) => callTool(LIST_ARTIFACTS_TOOL_NAME, args),
    update: (args: Record<string, unknown>) => callTool(UPDATE_ARTIFACT_TOOL_NAME, args),
    listArtifacts,
    updateArtifact,
    provider,
    toolSet,
    uploadRequests,
    downloadRequests,
    createdVersions,
    listedPrefixes,
    gatherArtifactDirMetadata,
  };
}

describe('push_artifact', () => {
  it('uploads every file, then creates the artifact with its first version', async () => {
    const { call, uploadRequests, listedPrefixes, createdVersions } = setup();
    const { isError, body } = await call({
      name: 'Q3 report',
      path: '/home/trueforge/report',
      entry_point: 'index.html',
    });

    expect(isError).toBe(false);
    const artifactId = String(body['artifact_id']);
    expect(artifactId).toMatch(/^[0-9a-z]{26}$/);
    expect(body).toEqual({ artifact_id: artifactId, name: 'Q3 report' });
    const rootPath = createdVersions[0]?.files_metadata.root_path ?? '';
    expect(rootPath).toMatch(new RegExp(`^artifacts/t1/${artifactId}/[0-9a-f-]+$`));
    expect(listedPrefixes).toEqual([`${rootPath}/`]);
    expect(createdVersions).toEqual([
      {
        artifact_id: artifactId,
        name: 'Q3 report',
        files_metadata: { entry_point: 'index.html', total_bytes: 8, root_path: rootPath, is_dir: true },
      },
    ]);
    expect(uploadRequests[0]).toEqual({
      base_path: '/home/trueforge/report',
      files: FILES.map(f => ({
        relative_path: f.relative_path,
        url: `https://s3.test/${rootPath}/${f.relative_path}`,
        headers: { 'content-length': '1' },
      })),
    });
  });

  it('adds a version to an existing artifact', async () => {
    const { call, createdVersions } = setup();
    const { isError, body } = await call({
      artifact_id: 'art-1',
      path: '/home/trueforge/report',
      entry_point: 'index.html',
    });
    expect(isError).toBe(false);
    expect(body).toEqual({ artifact_id: 'art-1', name: 'Report' });
    expect(createdVersions[0]).toMatchObject({ artifact_id: 'art-1', name: null });
  });

  it('normalizes entry_point', async () => {
    const { call, createdVersions } = setup();
    const { isError } = await call({ name: 'R', path: '/home/trueforge/report', entry_point: './index.html' });
    expect(isError).toBe(false);
    expect(createdVersions[0]?.files_metadata.entry_point).toBe('index.html');
  });

  it('pushes a single file from its parent directory with entry_point defaulting to the file', async () => {
    const file = { relative_path: 'report.md', size_bytes: 5, sha256_b64: 'aaa=' };
    const { call, uploadRequests, createdVersions, gatherArtifactDirMetadata } = setup({
      metadata: { success: true, exit_code: 0, error: null, base_path: '/home/trueforge', files: [file] },
      stored: prefix => storedFiles(prefix, [file]),
    });
    const { isError } = await call({ name: 'R', path: '/home/trueforge/report.md' });
    expect(isError).toBe(false);
    expect(gatherArtifactDirMetadata).toHaveBeenCalledWith('/home/trueforge/report.md');
    expect(uploadRequests[0]?.base_path).toBe('/home/trueforge');
    expect(createdVersions[0]?.files_metadata).toMatchObject({ entry_point: 'report.md', is_dir: false });
  });

  it('does not upload from a base_path other than the requested path', async () => {
    const { call, uploadRequests } = setup({
      metadata: { success: true, exit_code: 0, error: null, base_path: '/etc', files: FILES },
    });
    const { isError, body } = await call({ name: 'R', path: '/home/trueforge/report', entry_point: 'index.html' });
    expect(isError).toBe(true);
    expect(String(body['error_message'])).toContain('pushed files do not match path /home/trueforge/report');
    expect(uploadRequests).toHaveLength(0);
  });

  it('requires entry_point when pushing more than one file', async () => {
    const { call, createdVersions } = setup();
    const { isError, body } = await call({ name: 'R', path: '/home/trueforge/report' });
    expect(isError).toBe(true);
    expect(String(body['error_message'])).toContain('entry_point is required unless exactly one file is pushed');
    expect(createdVersions).toHaveLength(0);
  });

  it.each([
    ['a single top-level file', [{ relative_path: 'index.html', size_bytes: 5, sha256_b64: 'aaa=' }], false],
    ['a single nested file', [{ relative_path: 'site/index.html', size_bytes: 5, sha256_b64: 'aaa=' }], true],
    ['multiple files', FILES, true],
  ])('sets is_dir for %s', async (_name, files, isDir) => {
    const { call, createdVersions } = setup({
      metadata: { success: true, exit_code: 0, error: null, base_path: BASE_PATH, files },
      stored: prefix => storedFiles(prefix, files),
    });
    const entryPoint = files[0]?.relative_path ?? '';
    const { isError } = await call({ name: 'R', path: '/home/trueforge/report', entry_point: entryPoint });
    expect(isError).toBe(false);
    expect(createdVersions[0]?.files_metadata.is_dir).toBe(isDir);
  });

  it('fails on a missing name without scanning the directory', async () => {
    const { call, gatherArtifactDirMetadata } = setup();
    const { isError, body } = await call({ path: '/home/trueforge/report', entry_point: 'index.html' });
    expect(isError).toBe(true);
    expect(String(body['error_message'])).toContain('name is required');
    expect(gatherArtifactDirMetadata).not.toHaveBeenCalled();
  });

  it('rejects an invalid name at input validation without scanning the directory', async () => {
    const { call, gatherArtifactDirMetadata } = setup();
    const { isError, body } = await call({ name: 'a/b', path: '/home/trueforge/report', entry_point: 'index.html' });
    expect(isError).toBe(true);
    expect(body['error']).toBe('Validation failed');
    expect(gatherArtifactDirMetadata).not.toHaveBeenCalled();
  });

  it('normalizes the name before creating the artifact', async () => {
    const { call, createdVersions } = setup();
    await call({ name: '  Q3   report ', path: '/home/trueforge/report', entry_point: 'index.html' });
    expect(createdVersions[0]?.name).toBe('Q3 report');
  });

  it.each<[string, Parameters<typeof setup>[0], Record<string, unknown>, string]>([
    ['missing artifact', { existing: undefined }, { artifact_id: 'nope' }, 'Artifact not found: nope'],
    [
      "another user's artifact",
      { existing: { name: 'Report', access: undefined, latest_file_metadata: LATEST_FILE_METADATA } },
      { artifact_id: 'art-1' },
      'Artifact not found: art-1',
    ],
    [
      'read-only artifact',
      { existing: { name: 'Report', access: 'read', latest_file_metadata: LATEST_FILE_METADATA } },
      { artifact_id: 'art-1' },
      'User does not have access to push to this artifact.',
    ],
    [
      'sandbox metadata error',
      {
        metadata: {
          success: false,
          exit_code: 1,
          error: 'cannot read a: Permission denied',
          base_path: BASE_PATH,
          files: [],
        },
      },
      { name: 'R' },
      'Validation failed: cannot read a',
    ],
    [
      'failed upload',
      {
        uploaded: {
          success: false,
          exit_code: 1,
          files: [{ path: 'index.html', status: 403, error: 'SignatureDoesNotMatch' }],
        },
      },
      { name: 'R' },
      'Upload failed: index.html: SignatureDoesNotMatch',
    ],
    [
      'missing object',
      { stored: prefix => storedFiles(prefix).slice(1) },
      { name: 'R' },
      'Upload verification failed: index.html',
    ],
    [
      'size mismatch',
      { stored: prefix => storedFiles(prefix).map(o => ({ ...o, size_bytes: o.size_bytes + 1 })) },
      { name: 'R' },
      'Upload verification failed: index.html, img/chart.png',
    ],
    [
      'unexpected object',
      {
        stored: prefix => [
          ...storedFiles(prefix),
          { is_dir: false, relative_path: `${prefix}extra.js`, size_bytes: 1, last_modified: LAST_MODIFIED },
        ],
      },
      { name: 'R' },
      'Upload verification failed: unexpected objects',
    ],
  ])('fails on %s', async (_name, options, args, expected) => {
    const { call, createdVersions } = setup(options);
    const { isError, body } = await call({ path: '/home/trueforge/report', entry_point: 'index.html', ...args });
    expect(isError).toBe(true);
    expect(String(body['error_message'])).toContain(expected);
    expect(createdVersions).toHaveLength(0);
  });

  it('keeps a newly created sandbox when the transfer fails after creating it', async () => {
    const { call } = setup({
      gatherError: new ArtifactTransferError({
        sandboxInfo: SANDBOX_INFO,
        sandboxCreated: true,
        cause: new Error('connection reset'),
      }),
    });
    const response = await call({ name: 'R', path: '/home/trueforge/report', entry_point: 'index.html' });
    expect(response).toEqual({
      sandboxInfo: SANDBOX_INFO,
      sandboxCreated: true,
      isError: true,
      body: { error_message: 'Push failed: connection reset' },
    });
  });
});

describe('pull_artifact', () => {
  const rootPrefix = `${LATEST_FILE_METADATA.root_path}/`;

  it('fails once the turn has pulled the maximum number of times', async () => {
    const { pull, downloadRequests } = setup();
    for (let i = 0; i < MAX_ATTACHED_ARTIFACTS; i++) {
      expect((await pull({ artifact_id: 'art-1' })).isError).toBe(false);
    }
    expect(await pull({ artifact_id: 'art-1' })).toMatchObject({
      isError: true,
      body: { error_message: `Pull limit reached: at most ${String(MAX_ATTACHED_ARTIFACTS)} pulls per turn.` },
    });
    expect(downloadRequests).toHaveLength(MAX_ATTACHED_ARTIFACTS);
  });

  it('downloads every file of the latest version into the default directory', async () => {
    const { pull, listedPrefixes, downloadRequests } = setup();
    const response = await pull({ artifact_id: 'art-1' });

    expect(response).toEqual({
      sandboxInfo: SANDBOX_INFO,
      sandboxCreated: false,
      isError: false,
      body: { entry_point: 'index.html', downloaded_dir: 'artifacts/downloads/art-1' },
    });
    expect(listedPrefixes).toEqual([rootPrefix]);
    expect(downloadRequests).toEqual([
      {
        artifactId: 'art-1',
        request: {
          files: FILES.map(f => ({
            relative_path: f.relative_path,
            url: `https://s3.test/${rootPrefix}${f.relative_path}`,
          })),
        },
      },
    ]);
  });

  it('allows a read-only artifact', async () => {
    const { pull } = setup({
      existing: { name: 'Report', access: 'read', latest_file_metadata: LATEST_FILE_METADATA },
    });
    expect((await pull({ artifact_id: 'art-1' })).isError).toBe(false);
  });

  it.each<[string, Parameters<typeof setup>[0], string]>([
    ['missing artifact', { existing: undefined }, 'Artifact not found: art-1'],
    [
      "another user's artifact",
      { existing: { name: 'Report', access: undefined, latest_file_metadata: LATEST_FILE_METADATA } },
      'Artifact not found: art-1',
    ],
    ['version without files', { stored: () => [] }, 'No files found for artifact: art-1'],
    [
      'failed download',
      {
        downloaded: {
          success: false,
          exit_code: 1,
          base_path: 'artifacts/downloads/art-1',
          files: [{ path: 'index.html', status: 403, error: 'AccessDenied' }],
        },
      },
      'Download failed: index.html: AccessDenied',
    ],
  ])('fails on %s', async (_name, options, expected) => {
    const { pull } = setup(options);
    const { isError, body } = await pull({ artifact_id: 'art-1' });
    expect(isError).toBe(true);
    expect(String(body['error_message'])).toContain(expected);
  });
});

describe('list_artifacts', () => {
  const page = {
    artifacts: [
      {
        artifact_id: 'art-1',
        name: 'Report',
        created_by_subject: { subject_display_name: 'User' },
        files_metadata: { is_dir: true, total_bytes: 8, entry_point: 'index.html' },
        created_at: '2026-11-26T00:00:00.000Z',
        updated_at: '2026-11-27T00:00:00.000Z',
      },
    ],
    next_page_token: 'page-2',
  };

  it('returns the first page of 25 by default with the provider page unchanged', async () => {
    const { list, listArtifacts } = setup({ listed: { ok: true, page } });
    expect(await list({})).toEqual({ sandboxInfo: undefined, sandboxCreated: undefined, isError: false, body: page });
    expect(listArtifacts).toHaveBeenCalledWith({ limit: 25, page_token: null });
  });

  it('passes the given limit', async () => {
    const { list, listArtifacts } = setup();
    expect(await list({ limit: 3 })).toMatchObject({ isError: false, body: { artifacts: [], next_page_token: null } });
    expect(listArtifacts).toHaveBeenCalledWith({ limit: 3, page_token: null });
  });

  it('clamps a limit above 25 to 25', async () => {
    const { list, listArtifacts } = setup();
    await list({ limit: 26 });
    expect(listArtifacts).toHaveBeenCalledWith({ limit: 25, page_token: null });
  });

  it('passes the page token through', async () => {
    const { list, listArtifacts } = setup();
    await list({ page_token: 'page-2' });
    expect(listArtifacts).toHaveBeenCalledWith({ limit: 25, page_token: 'page-2' });
  });

  it.each([0, 1.5])('rejects limit %s at input validation', async limit => {
    const { list, listArtifacts } = setup();
    const { isError, body } = await list({ limit });
    expect(isError).toBe(true);
    expect(body['error']).toBe('Validation failed');
    expect(listArtifacts).not.toHaveBeenCalled();
  });

  it('rejects an empty page token at input validation', async () => {
    const { list, listArtifacts } = setup();
    const { isError, body } = await list({ page_token: '' });
    expect(isError).toBe(true);
    expect(body['error']).toBe('Validation failed');
    expect(listArtifacts).not.toHaveBeenCalled();
  });

  it('fails with a readable error when the page token is invalid', async () => {
    const { list } = setup({ listed: { ok: false, error: 'invalid_page_token' } });
    const { isError, body } = await list({ page_token: 'bogus' });
    expect(isError).toBe(true);
    expect(body).toEqual({
      error_message:
        'Invalid page_token: pass a next_page_token returned by list_artifacts, or omit it for the first page.',
    });
  });

  it('fails when the provider fails', async () => {
    const { list } = setup({ listError: new Error('db down') });
    const { isError, body } = await list({});
    expect(isError).toBe(true);
    expect(body).toEqual({ error_message: 'List failed: db down' });
  });
});

describe('update_artifact', () => {
  it('renames the artifact and returns it as data', async () => {
    const { update, updateArtifact } = setup();
    const { isError, body } = await update({ artifact_id: 'art-1', name: '  Q4   summary ' });
    expect(isError).toBe(false);
    expect(body).toEqual({ data: { ...UPDATED, name: 'Q4 summary' } });
    expect(updateArtifact).toHaveBeenCalledWith({ artifact_id: 'art-1', name: 'Q4 summary' });
  });

  it('rejects an invalid name at input validation', async () => {
    const { update, updateArtifact } = setup();
    const { isError, body } = await update({ artifact_id: 'art-1', name: 'a/b' });
    expect(isError).toBe(true);
    expect(body['error']).toBe('Validation failed');
    expect(updateArtifact).not.toHaveBeenCalled();
  });

  it.each<[string, Parameters<typeof setup>[0], string]>([
    ['missing artifact', { existing: undefined }, 'Artifact not found: art-1'],
    [
      "another user's artifact",
      { existing: { name: 'Report', access: undefined, latest_file_metadata: LATEST_FILE_METADATA } },
      'Artifact not found: art-1',
    ],
    [
      'read-only artifact',
      { existing: { name: 'Report', access: 'read', latest_file_metadata: LATEST_FILE_METADATA } },
      'User does not have access to update this artifact.',
    ],
    ['artifact removed before the update', { updated: undefined }, 'Artifact not found: art-1'],
    ['provider failure', { updateError: new Error('db down') }, 'Update failed: db down'],
    ['lookup failure', { existingError: new Error('db down') }, 'Update failed: db down'],
  ])('fails on %s', async (_name, options, expected) => {
    const { update } = setup(options);
    const { isError, body } = await update({ artifact_id: 'art-1', name: 'Renamed' });
    expect(isError).toBe(true);
    expect(body).toEqual({ error_message: expected });
  });
});

describe('artifact operation metrics', () => {
  beforeEach(() => {
    mockMetrics.recordArtifactOperation.mockClear();
  });

  const lastRecord = () => mockMetrics.recordArtifactOperation.mock.calls.at(-1)?.[0];

  it('records a successful call with its operation', async () => {
    const { list } = setup();
    await list({});
    expect(mockMetrics.recordArtifactOperation).toHaveBeenCalledTimes(1);
    expect(lastRecord()).toEqual({ operation: 'list', outcome: 'success', durationSeconds: expect.any(Number) });
  });

  it('records a caller error as rejected', async () => {
    const { update } = setup({ existing: undefined });
    await update({ artifact_id: 'art-1', name: 'Renamed' });
    expect(lastRecord()).toMatchObject({ operation: 'update', outcome: 'rejected' });
  });

  it('records an object store failure while listing stored files as storage_error', async () => {
    const { pull } = setup({
      stored: () => {
        throw new Error('AccessDenied');
      },
    });
    const { isError } = await pull({ artifact_id: 'art-1' });
    expect(isError).toBe(true);
    expect(lastRecord()).toMatchObject({ operation: 'pull', outcome: 'storage_error' });
  });

  it('records a missing stored prefix as storage_error', async () => {
    const { pull } = setup({ stored: () => [] });
    await pull({ artifact_id: 'art-1' });
    expect(lastRecord()).toMatchObject({ operation: 'pull', outcome: 'storage_error' });
  });

  it('records a failed sandbox upload as transfer_error', async () => {
    const { call } = setup({
      uploaded: { success: false, exit_code: 1, files: [{ path: 'index.html', status: 403, error: 'denied' }] },
    });
    await call({ name: 'Q3 report', path: '/home/trueforge/report', entry_point: 'index.html' });
    expect(lastRecord()).toMatchObject({ operation: 'push', outcome: 'transfer_error' });
  });

  it('records a sandbox transfer that throws as transfer_error', async () => {
    const { call } = setup({
      gatherError: new ArtifactTransferError({
        sandboxInfo: SANDBOX_INFO,
        sandboxCreated: false,
        cause: new Error('connection reset'),
      }),
    });
    await call({ name: 'R', path: '/home/trueforge/report', entry_point: 'index.html' });
    expect(lastRecord()).toMatchObject({ operation: 'push', outcome: 'transfer_error' });
  });

  it('records a provider failure inside a handler as error', async () => {
    const { update } = setup({ updateError: new Error('db down') });
    await update({ artifact_id: 'art-1', name: 'Renamed' });
    expect(lastRecord()).toMatchObject({ operation: 'update', outcome: 'error' });
  });

  it('records an error when the handler throws past its own catch', async () => {
    const { pull } = setup({ existingError: new Error('db down') });
    await expect(pull({ artifact_id: 'art-1' })).rejects.toThrow('db down');
    expect(lastRecord()).toMatchObject({ operation: 'pull', outcome: 'error' });
  });
});
