import type { Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IObjectStore } from '@truefoundry/trueforge-core/core';
import { resolveTurnArtifactsProvider } from '../../../src/artifacts/turnArtifacts';
import type { ArtifactsConfig } from '../../../src/config';
import type { ArtifactRecord, ArtifactVersionRecord, ListArtifactsInput } from '../../../src/db/artifactStore';

const SUBJECT: Subject = { subject_id: 'u1', subject_type: 'user', subject_display_name: 'User' };
const OBJECT_STORE: IObjectStore = {
  presignPut: () => Promise.resolve({ url: 'https://s3.test/a', headers: {} }),
  presignGet: () => Promise.resolve('https://s3.test/a'),
  listObjects: () => Promise.resolve([]),
};
const FILES_METADATA = { entry_point: 'index.html', total_bytes: 5, root_path: 'artifacts/t1/art-new/p1' };
const ARTIFACTS_CONFIG: ArtifactsConfig = { tenants: { t1: { enabled: 'on' } }, max_files: 5, max_total_bytes: 100 };

function artifactRecord(overrides: Partial<ArtifactRecord> = {}): ArtifactRecord {
  return {
    id: 'art-1',
    name: 'Report',
    latest_file_metadata: FILES_METADATA,
    created_by_subject: SUBJECT,
    created_at: '2026-11-26T00:00:00.000Z',
    updated_at: '2026-11-26T00:00:00.000Z',
    ...overrides,
  };
}

function setup(
  options: {
    existing?: ArtifactRecord;
    objectStore?: IObjectStore | undefined;
    overrides?: Partial<Parameters<typeof resolveTurnArtifactsProvider>[0]>;
  } = {},
) {
  const version: ArtifactVersionRecord = {
    artifact_id: 'art-new',
    version: 1,
    files_metadata: FILES_METADATA,
    created_by_subject: SUBJECT,
    created_by_session_id: 's1',
    created_by_agent_id: 'agent-1',
    created_at: '2026-11-26T00:00:00.000Z',
  };
  const createVersion = jest.fn((): Promise<ArtifactVersionRecord | undefined> => Promise.resolve(version));
  const listArtifacts = jest.fn((_input: ListArtifactsInput) =>
    Promise.resolve({
      data: options.existing === undefined ? [] : [options.existing],
      pagination: { limit: 25 },
    }),
  );
  const provider = resolveTurnArtifactsProvider({
    tenant_id: 't1',
    session_id: 's1',
    agent_id: 'agent-1',
    subject: SUBJECT,
    artifactStore: {
      getArtifact: ({ id }) => Promise.resolve(options.existing?.id === id ? options.existing : undefined),
      listArtifacts,
      createVersion,
    },
    resolveObjectStore: () => ('objectStore' in options ? options.objectStore : OBJECT_STORE),
    artifactsConfig: ARTIFACTS_CONFIG,
    ...options.overrides,
  });
  return { provider, createVersion, listArtifacts };
}

const CREATED_BY = { created_by_subject: SUBJECT, created_by_session_id: 's1', created_by_agent_id: 'agent-1' };

describe('resolveTurnArtifactsProvider', () => {
  it('is undefined when the tenant has no object store', () => {
    expect(setup({ objectStore: undefined }).provider).toBeUndefined();
  });

  it.each([
    ['artifact store', { artifactStore: undefined }],
    ['object store resolver', { resolveObjectStore: undefined }],
    ['artifacts config', { artifactsConfig: undefined }],
  ])('is undefined without an %s', (_name, overrides) => {
    expect(setup({ overrides }).provider).toBeUndefined();
  });

  it('uses the configured limits', () => {
    expect(setup().provider?.limits).toEqual({ max_files: 5, max_total_bytes: 100 });
  });

  it.each([
    ['a missing artifact', undefined, undefined],
    [
      "another user's artifact",
      artifactRecord({ created_by_subject: { ...SUBJECT, subject_id: 'u2' } }),
      { name: 'Report', access: 'none', latest_file_metadata: FILES_METADATA },
    ],
    [
      "the user's own artifact",
      artifactRecord(),
      { name: 'Report', access: 'write', latest_file_metadata: FILES_METADATA },
    ],
  ])('returns the access to %s', async (_name, existing, expected) => {
    const { provider } = setup(existing === undefined ? {} : { existing });
    await expect(provider?.getArtifactWithAccess({ artifact_id: 'art-1' })).resolves.toEqual(expected);
  });

  it("lists the user's artifacts up to the limit", async () => {
    const { provider, listArtifacts } = setup({ existing: artifactRecord() });

    await expect(provider?.listArtifacts({ limit: 3 })).resolves.toEqual([
      {
        artifact_id: 'art-1',
        name: 'Report',
        created_by_subject: { subject_display_name: 'User' },
        latest_file_metadata: FILES_METADATA,
        created_at: '2026-11-26T00:00:00.000Z',
        updated_at: '2026-11-26T00:00:00.000Z',
      },
    ]);
    expect(listArtifacts).toHaveBeenCalledWith({ tenant_id: 't1', created_by_subject_id: 'u1', limit: 3 });
  });

  it.each([
    ['every page without a limit', null, ['art-1', 'art-2'], [undefined, 'p2']],
    ['only the first page with a limit', 1, ['art-1'], [undefined]],
  ])('lists %s', async (_name, limit, ids, pageTokens) => {
    const { provider, listArtifacts } = setup();
    listArtifacts.mockImplementation(({ page_token }) =>
      Promise.resolve(
        page_token === undefined
          ? { data: [artifactRecord()], pagination: { limit: 25, next_page_token: 'p2' } }
          : { data: [artifactRecord({ id: 'art-2' })], pagination: { limit: 25 } },
      ),
    );

    const listed = await provider?.listArtifacts({ limit });
    expect(listed?.map(a => a.artifact_id)).toEqual(ids);
    expect(listArtifacts.mock.calls.map(([input]) => input.page_token)).toEqual(pageTokens);
  });

  it.each([
    ['a new artifact', 'Q3 report'],
    ['an existing artifact', null],
  ])('creates a version of %s in one store call bound to the session', async (_name, name) => {
    const { provider, createVersion } = setup();

    await expect(
      provider?.createVersion({ artifact_id: 'art-new', name, files_metadata: FILES_METADATA }),
    ).resolves.toEqual({ version: 1 });

    expect(createVersion).toHaveBeenCalledTimes(1);
    expect(createVersion).toHaveBeenCalledWith({
      tenant_id: 't1',
      artifact_id: 'art-new',
      name,
      files_metadata: FILES_METADATA,
      ...CREATED_BY,
    });
  });

  it('is undefined when the store creates no version', async () => {
    const { provider, createVersion } = setup();
    createVersion.mockResolvedValueOnce(undefined);

    await expect(
      provider?.createVersion({ artifact_id: 'art-1', name: null, files_metadata: FILES_METADATA }),
    ).resolves.toBeUndefined();
  });
});
