import type { IArtifactsProvider } from '../../../../src/core/artifacts/ArtifactsProvider';
import { artifacts, PUSH_ARTIFACT_TOOL_NAME } from '../../../../src/core/capabilities/builtins/Artifacts';
import { InstructionBuilder } from '../../../../src/core/InstructionBuilder';
import type {
  ArtifactDirMetadata,
  ArtifactUploadRequest,
  ArtifactUploadResult,
} from '../../../../src/core/sandbox/artifacts/artifactTransfer';
import { ArtifactTransferError, type ArtifactTransferRun } from '../../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger } from '../../harnessMocks';

const SANDBOX_INFO = { sandbox_id: 'v1:test:raw-1' };
const FILES = [
  { relative_path: 'index.html', size_bytes: 5, sha256_b64: 'aaa=' },
  { relative_path: 'img/chart.png', size_bytes: 3, sha256_b64: 'bbb=' },
];

type CreateVersionInput = Parameters<IArtifactsProvider['createVersion']>[0];
type ArtifactAccess = Awaited<ReturnType<IArtifactsProvider['getArtifactAccess']>>;
type StoredObjects = Awaited<ReturnType<IArtifactsProvider['objectStore']['listObjects']>>;

const LAST_MODIFIED = '2026-01-01T00:00:00.000Z';

const storedFiles = (prefix: string, files = FILES): Extract<StoredObjects[number], { is_dir: false }>[] =>
  files.map(f => ({
    is_dir: false,
    relative_path: `${prefix}${f.relative_path}`,
    size_bytes: f.size_bytes,
    last_modified: LAST_MODIFIED,
  }));

function run<T>(result: T): Promise<ArtifactTransferRun<T>> {
  return Promise.resolve({ result, sandboxInfo: SANDBOX_INFO, sandboxCreated: false });
}

function setup(
  options: {
    metadata?: ArtifactDirMetadata;
    gatherError?: Error;
    uploaded?: ArtifactUploadResult;
    stored?: (prefix: string) => StoredObjects;
    existing?: ArtifactAccess;
  } = {},
) {
  const uploadRequests: ArtifactUploadRequest[] = [];
  const createdVersions: CreateVersionInput[] = [];
  const listedPrefixes: string[] = [];
  const gatherArtifactDirMetadata = jest.fn((_dir: string) =>
    options.gatherError === undefined
      ? run(options.metadata ?? { success: true, exit_code: 0, error: null, files: FILES })
      : Promise.reject(options.gatherError),
  );
  const provider: IArtifactsProvider = {
    tenantId: 't1',
    getArtifactAccess: () =>
      Promise.resolve('existing' in options ? options.existing : { name: 'Report', access: 'write' }),
    createVersion: input => {
      createdVersions.push(input);
      return Promise.resolve({ version: input.name === null ? 2 : 1 });
    },
    objectStore: {
      presignPut: input =>
        Promise.resolve({ url: `https://s3.test/${input.relative_path}`, headers: { 'content-length': '1' } }),
      presignGet: ({ relative_path }) => Promise.resolve(`https://s3.test/${relative_path}`),
      listObjects: ({ prefix }) => {
        listedPrefixes.push(prefix);
        return Promise.resolve((options.stored ?? storedFiles)(prefix));
      },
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
      },
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
    }).systemToolSets ?? [];
  const call = async (args: Record<string, unknown>) => {
    if (toolSet === undefined) {
      throw new Error('push_artifact tool set missing');
    }
    const response = await toolSet.callTool({ name: PUSH_ARTIFACT_TOOL_NAME, arguments: args });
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
    call,
    provider,
    toolSet,
    uploadRequests,
    createdVersions,
    listedPrefixes,
    gatherArtifactDirMetadata,
  };
}

describe('push_artifact', () => {
  it('describes its limits and restrictions', async () => {
    const { toolSet } = setup();
    const listed = await toolSet?.listTools();
    if (!listed || 'authRequired' in listed) {
      throw new Error('expected listTools result');
    }
    expect(listed.result.tools[0]?.description).toContain('at most 25 files and 1000 bytes in total');
  });

  it('adds an artifacts instruction', () => {
    const [build] =
      artifacts({
        provider: setup().provider,
        sandbox: { gatherArtifactDirMetadata: jest.fn(), uploadArtifactFiles: jest.fn() },
        tracing: NOOP_AGENT_TRACING,
        logger: makeSilentLogger(),
      }).instructionBuilders ?? [];
    const builder = InstructionBuilder.createSystemPrompt('identity');
    build?.(builder);
    expect(builder.build()).toContain(`The Agent has a system tool, ${PUSH_ARTIFACT_TOOL_NAME},`);
  });

  it('uploads every file, then creates the artifact with its first version', async () => {
    const { call, uploadRequests, listedPrefixes, createdVersions } = setup();
    const { isError, body } = await call({
      name: 'Q3 report',
      dir: '/home/trueforge/report',
      entry_point: 'index.html',
    });

    expect(isError).toBe(false);
    const artifactId = String(body['artifact_id']);
    expect(artifactId).toMatch(/^[0-9a-z]{26}$/);
    expect(body).toEqual({
      artifact_id: artifactId,
      name: 'Q3 report',
      url: `/artifacts/${artifactId}`,
    });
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
      concurrency: 4,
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
      dir: '/home/trueforge/report',
      entry_point: 'index.html',
    });
    expect(isError).toBe(false);
    expect(body).toEqual({ artifact_id: 'art-1', name: 'Report', url: '/artifacts/art-1' });
    expect(createdVersions[0]).toMatchObject({ artifact_id: 'art-1', name: null });
  });

  it('normalizes entry_point', async () => {
    const { call, createdVersions } = setup();
    const { isError } = await call({ name: 'R', dir: '/home/trueforge/report', entry_point: './index.html' });
    expect(isError).toBe(false);
    expect(createdVersions[0]?.files_metadata.entry_point).toBe('index.html');
  });

  it.each([
    ['a single top-level file', [{ relative_path: 'index.html', size_bytes: 5, sha256_b64: 'aaa=' }], false],
    ['a single nested file', [{ relative_path: 'site/index.html', size_bytes: 5, sha256_b64: 'aaa=' }], true],
    ['multiple files', FILES, true],
  ])('sets is_dir for %s', async (_name, files, isDir) => {
    const { call, createdVersions } = setup({
      metadata: { success: true, exit_code: 0, error: null, files },
      stored: prefix => storedFiles(prefix, files),
    });
    const entryPoint = files[0]?.relative_path ?? '';
    const { isError } = await call({ name: 'R', dir: '/home/trueforge/report', entry_point: entryPoint });
    expect(isError).toBe(false);
    expect(createdVersions[0]?.files_metadata.is_dir).toBe(isDir);
  });

  it('fails on a missing name without scanning the directory', async () => {
    const { call, gatherArtifactDirMetadata } = setup();
    const { isError, body } = await call({ dir: '/home/trueforge/report', entry_point: 'index.html' });
    expect(isError).toBe(true);
    expect(String(body['error_message'])).toContain('name is required');
    expect(gatherArtifactDirMetadata).not.toHaveBeenCalled();
  });

  it('rejects an invalid name at input validation without scanning the directory', async () => {
    const { call, gatherArtifactDirMetadata } = setup();
    const { isError, body } = await call({ name: 'a/b', dir: '/home/trueforge/report', entry_point: 'index.html' });
    expect(isError).toBe(true);
    expect(body['error']).toBe('Validation failed');
    expect(gatherArtifactDirMetadata).not.toHaveBeenCalled();
  });

  it('normalizes the name before creating the artifact', async () => {
    const { call, createdVersions } = setup();
    await call({ name: '  Q3   report ', dir: '/home/trueforge/report', entry_point: 'index.html' });
    expect(createdVersions[0]?.name).toBe('Q3 report');
  });

  it.each<[string, Parameters<typeof setup>[0], Record<string, unknown>, string]>([
    ['missing artifact', { existing: undefined }, { artifact_id: 'nope' }, 'Artifact not found: nope'],
    [
      "another user's artifact",
      { existing: { name: 'Report', access: 'none' } },
      { artifact_id: 'art-1' },
      'User does not have access to push to this artifact.',
    ],
    [
      'read-only artifact',
      { existing: { name: 'Report', access: 'read' } },
      { artifact_id: 'art-1' },
      'User does not have access to push to this artifact.',
    ],
    [
      'sandbox metadata error',
      { metadata: { success: false, exit_code: 1, error: 'cannot read a: Permission denied', files: [] } },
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
    const { isError, body } = await call({ dir: '/home/trueforge/report', entry_point: 'index.html', ...args });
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
    const response = await call({ name: 'R', dir: '/home/trueforge/report', entry_point: 'index.html' });
    expect(response).toEqual({
      sandboxInfo: SANDBOX_INFO,
      sandboxCreated: true,
      isError: true,
      body: { error_message: 'Push failed: connection reset' },
    });
  });
});
