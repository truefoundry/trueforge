import type { IArtifactsProvider } from '../../../../src/core/artifacts/ArtifactsProvider';
import type { AgentCapability } from '../../../../src/core/capabilities/AgentCapability';
import {
  artifacts,
  LIST_ARTIFACTS_TOOL_NAME,
  PULL_ARTIFACT_TOOL_NAME,
  PUSH_ARTIFACT_TOOL_NAME,
} from '../../../../src/core/capabilities/builtins/Artifacts';
import { MAX_ATTACHED_ARTIFACTS } from '../../../../src/core/events/schema';
import { InstructionBuilder } from '../../../../src/core/InstructionBuilder';
import type { InternalEnrichedToolCall } from '../../../../src/core/llm/LLMTypes';
import { type ContextMessage, InternalEventType } from '../../../../src/core/runtime/AgentThread.types';
import { internalSystemMessage } from '../../../../src/core/runtime/contextUtils';
import type {
  ArtifactDirMetadata,
  ArtifactDownloadRequest,
  ArtifactDownloadResult,
  ArtifactUploadRequest,
  ArtifactUploadResult,
} from '../../../../src/core/sandbox/artifacts/artifactTransfer';
import { ArtifactTransferError, type ArtifactTransferRun } from '../../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../../src/core/tracing/NoopAgentTracing';
import { makeMockILLM, makeSilentLogger, TEST_MODEL_NAME } from '../../harnessMocks';

const SANDBOX_INFO = { sandbox_id: 'v1:test:raw-1' };
const FILES = [
  { relative_path: 'index.html', size_bytes: 5, sha256_b64: 'aaa=' },
  { relative_path: 'img/chart.png', size_bytes: 3, sha256_b64: 'bbb=' },
];

type CreateVersionInput = Parameters<IArtifactsProvider['createVersion']>[0];
type ArtifactWithAccess = Awaited<ReturnType<IArtifactsProvider['getArtifactWithAccess']>>;
type StoredObjects = Awaited<ReturnType<IArtifactsProvider['objectStore']['listObjects']>>;
type ListArtifactsCall = Parameters<IArtifactsProvider['listArtifacts']>[0];
type ListResult = Awaited<ReturnType<IArtifactsProvider['listArtifacts']>>;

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
    listed?: ListResult;
    listError?: Error;
  } = {},
) {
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
      ? run(options.metadata ?? { success: true, exit_code: 0, error: null, files: FILES })
      : Promise.reject(options.gatherError),
  );
  const provider: IArtifactsProvider = {
    tenantId: 't1',
    getArtifactWithAccess: () =>
      Promise.resolve(
        'existing' in options
          ? options.existing
          : { name: 'Report', access: 'write', latest_file_metadata: LATEST_FILE_METADATA },
      ),
    listArtifacts,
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
  const capability = artifacts({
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
  });
  const [toolSet] = capability.systemToolSets ?? [];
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
    listArtifacts,
    provider,
    capability,
    toolSet,
    uploadRequests,
    downloadRequests,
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
        sandbox: {
          gatherArtifactDirMetadata: jest.fn(),
          uploadArtifactFiles: jest.fn(),
          downloadArtifactFiles: jest.fn(),
        },
        tracing: NOOP_AGENT_TRACING,
        logger: makeSilentLogger(),
      }).instructionBuilders ?? [];
    const builder = InstructionBuilder.createSystemPrompt('identity');
    build?.(builder);
    expect(builder.build()).toContain(
      `The Agent has system tools, ${PUSH_ARTIFACT_TOOL_NAME}, ${PULL_ARTIFACT_TOOL_NAME} and ${LIST_ARTIFACTS_TOOL_NAME}, for artifacts`,
    );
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
      { existing: { name: 'Report', access: undefined, latest_file_metadata: LATEST_FILE_METADATA } },
      { artifact_id: 'art-1' },
      'User does not have access to push to this artifact.',
    ],
    [
      'read-only artifact',
      { existing: { name: 'Report', access: 'read', latest_file_metadata: LATEST_FILE_METADATA } },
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

describe('pull_artifact', () => {
  const rootPrefix = `${LATEST_FILE_METADATA.root_path}/`;

  it('describes its output', async () => {
    const { toolSet } = setup();
    const listed = await toolSet?.listTools();
    if (!listed || 'authRequired' in listed) {
      throw new Error('expected listTools result');
    }
    const description = listed.result.tools.find(t => t.name === PULL_ARTIFACT_TOOL_NAME)?.description;
    expect(description).toContain('Returns the downloaded_dir');
    expect(description).toContain('replaces the previously pulled copy');
  });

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

  function toolCall(id: string, server: string, name: string): InternalEnrichedToolCall {
    return {
      id,
      type: 'function',
      function: { name, arguments: '{}' },
      tool_info: { type: 'truefoundry-system', mcp_server_id: '', mcp_server_name: server, original_tool_name: name },
    };
  }

  function assistantWithPulls(prefix: string, count: number): ContextMessage {
    return {
      role: 'assistant',
      content: null,
      tool_calls: Array.from({ length: count }, (_, i) =>
        toolCall(`${prefix}-${String(i)}`, 'artifacts', 'pull_artifact'),
      ),
    };
  }

  async function preLLMOutputs(capability: AgentCapability, context: ContextMessage[]): Promise<unknown[]> {
    const processor = capability.preLLMProcessors?.[0];
    if (processor === undefined) {
      throw new Error('expected an artifacts preLLM processor');
    }
    const outputs: unknown[] = [];
    for await (const output of processor.processPreLLM({
      threadId: 'main',
      currentContextUsage: { prompt_tokens: 0, completion_tokens: 0 },
      context,
      model: { client: makeMockILLM(), name: TEST_MODEL_NAME },
      autoRouted: false,
      decision: null,
    })) {
      outputs.push(output);
    }
    return outputs;
  }

  it("counts the turn's earlier pulls before a model call and persists the count once", async () => {
    const { capability, pull } = setup();
    const context: ContextMessage[] = [
      { role: 'user', content: 'previous turn' },
      assistantWithPulls('old', 5),
      { role: 'user', content: 'this turn' },
      internalSystemMessage('note'),
      assistantWithPulls('a', 6),
      {
        role: 'assistant',
        content: null,
        tool_calls: [toolCall('b', 'artifacts', 'list_artifacts'), toolCall('c', 'other', 'pull_artifact')],
      },
    ];

    expect(await preLLMOutputs(capability, context)).toEqual([
      { type: InternalEventType.CAPABILITY_STATE, key: capability.state?.key, state: 6 },
    ]);
    expect(await preLLMOutputs(capability, context)).toEqual([]);
    for (let i = 6; i < MAX_ATTACHED_ARTIFACTS; i++) {
      expect((await pull({ artifact_id: 'art-1' })).isError).toBe(false);
    }
    expect((await pull({ artifact_id: 'art-1' })).isError).toBe(true);
  });

  it('carries the persisted count into a resumed turn', async () => {
    const { capability, pull } = setup();
    capability.state?.load(MAX_ATTACHED_ARTIFACTS - 1);

    expect((await pull({ artifact_id: 'art-1' })).isError).toBe(false);
    expect((await pull({ artifact_id: 'art-1' })).isError).toBe(true);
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
      'User does not have access to pull this artifact.',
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

  it('describes its output and pagination', async () => {
    const { toolSet } = setup();
    const tools = await toolSet?.listTools();
    if (!tools || 'authRequired' in tools) {
      throw new Error('expected listTools result');
    }
    const description = tools.result.tools.find(t => t.name === LIST_ARTIFACTS_TOOL_NAME)?.description;
    expect(description).toContain('most recently updated first');
    expect(description).toContain('default and maximum 25');
    expect(description).toContain('next_page_token');
  });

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
