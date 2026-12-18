import {
  type CreateTurnUserMessage,
  InvalidPageTokenError,
  type Subject,
} from '@truefoundry/trueforge-core/agent-session';
import type { IObjectStore } from '@truefoundry/trueforge-core/core';
import { resolveAttachedArtifacts, resolveTurnArtifactsProvider } from '../../../src/artifacts/turnArtifacts';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import type { RequestContext } from '../../../src/auth/identity';
import type { RoleGrantRecord } from '../../../src/db/accessControlStore';
import type {
  ArtifactRecord,
  ArtifactVersionRecord,
  ListArtifactsInput,
  UpdateArtifactInput,
} from '../../../src/db/artifactStore';
import type { Role } from '../../../src/schemas/roles';

const SUBJECT: Subject = { subject_id: 'u1', subject_type: 'user', subject_display_name: 'User' };
const REQUEST_CONTEXT: RequestContext = {
  tenant_id: 't1',
  subject: { id: 'u1', type: 'user', display_name: 'User' },
  roles: [],
  user_credential: 'token',
};
const OBJECT_STORE: IObjectStore = {
  putObject: () => Promise.reject(new Error('unused')),
  headObject: () => Promise.reject(new Error('unused')),
  getObject: () => Promise.reject(new Error('unused')),
  deleteObject: () => Promise.reject(new Error('unused')),
  presignPut: () => Promise.resolve({ url: 'https://s3.test/a', headers: {} }),
  presignGet: () => Promise.resolve('https://s3.test/a'),
  listObjects: () => Promise.resolve([]),
  deleteObjects: () => Promise.resolve(),
};
const FILES_METADATA = { entry_point: 'index.html', total_bytes: 5, root_path: 'artifacts/t1/art-new/p1' };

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
    /** Role the caller's team holds on `existing`. */
    teamRole?: Role;
    nextPageToken?: string;
    listError?: Error;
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
    options.listError === undefined
      ? Promise.resolve({
          data: options.existing === undefined ? [] : [options.existing],
          pagination:
            options.nextPageToken === undefined ? { limit: 25 } : { limit: 25, next_page_token: options.nextPageToken },
        })
      : Promise.reject(options.listError),
  );
  const updateArtifact = jest.fn((input: UpdateArtifactInput): Promise<ArtifactRecord | undefined> =>
    Promise.resolve(options.existing?.id === input.id ? { ...options.existing, name: input.name } : undefined),
  );
  const { existing, teamRole } = options;
  const provider = resolveTurnArtifactsProvider({
    tenant_id: 't1',
    session_id: 's1',
    agent_id: 'agent-1',
    requestContext: REQUEST_CONTEXT,
    authorizer: new TrueForgeAuthorizer(),
    accessControlStore: {
      listSubjectRoleGrants: ({ resource_ids, subjects }) =>
        Promise.resolve(
          existing !== undefined &&
            teamRole !== undefined &&
            resource_ids.includes(existing.id) &&
            subjects.some(s => s.subject_type === 'team' && s.subject_id === 'eng')
            ? [
                {
                  resource_id: existing.id,
                  subject_type: 'team',
                  subject_id: 'eng',
                  role: teamRole,
                  created_at: '2026-11-26T00:00:00.000Z',
                } satisfies RoleGrantRecord,
              ]
            : [],
        ),
    },
    teamStore: { getCallerTeamIds: () => Promise.resolve(['eng']) },
    artifactStore: {
      getArtifact: ({ id }) => Promise.resolve(existing?.id === id ? existing : undefined),
      getOwnedIds: ({ ids, subject_id }) =>
        Promise.resolve(
          existing !== undefined && ids.includes(existing.id) && existing.created_by_subject.subject_id === subject_id
            ? [existing.id]
            : [],
        ),
      listArtifacts,
      createVersion,
      updateArtifact,
    },
    resolveObjectStore: () => ('objectStore' in options ? options.objectStore : OBJECT_STORE),
    artifactsEnabled: true,
    ...options.overrides,
  });
  return { provider, createVersion, listArtifacts, updateArtifact };
}

const CREATED_BY = { created_by_subject: SUBJECT, created_by_session_id: 's1', created_by_agent_id: 'agent-1' };
/** The caller's own artifacts plus those granted to the tenant, the user or their team. */
const LIST_CALLER = {
  tenant_id: 't1',
  created_by_subject_id: 'u1',
  granted_to_subjects: [
    { subject_type: 'tenant', subject_id: 't1' },
    { subject_type: 'user', subject_id: 'u1' },
    { subject_type: 'team', subject_id: 'eng' },
  ],
};

describe('resolveTurnArtifactsProvider', () => {
  it('is undefined when the tenant has no object store', () => {
    expect(setup({ objectStore: undefined }).provider).toBeUndefined();
  });

  it.each([
    ['authorizer', { authorizer: undefined }],
    ['access control store', { accessControlStore: undefined }],
    ['team store', { teamStore: undefined }],
    ['artifact store', { artifactStore: undefined }],
    ['object store resolver', { resolveObjectStore: undefined }],
    ['artifacts off for the tenant', { artifactsEnabled: false }],
  ])('is undefined without an %s', (_name, overrides) => {
    expect(setup({ overrides }).provider).toBeUndefined();
  });

  it('uses the fixed limits', () => {
    expect(setup().provider?.limits).toEqual({ max_files: 25, max_total_bytes: 25 * 1024 * 1024 });
  });

  const othersArtifact = artifactRecord({ created_by_subject: { ...SUBJECT, subject_id: 'u2' } });
  const withAccess = (access: 'read' | 'write' | undefined) => ({
    name: 'Report',
    access,
    latest_file_metadata: FILES_METADATA,
  });
  it.each([
    ['a missing artifact', {}, undefined],
    ["another user's ungranted artifact", { existing: othersArtifact }, withAccess(undefined)],
    [
      "another user's artifact the team can view",
      { existing: othersArtifact, teamRole: 'artifact-viewer' },
      withAccess('read'),
    ],
    [
      "another user's artifact the team can edit",
      { existing: othersArtifact, teamRole: 'artifact-editor' },
      withAccess('write'),
    ],
    ["the user's own artifact", { existing: artifactRecord() }, withAccess('write')],
  ] satisfies [string, Parameters<typeof setup>[0], ReturnType<typeof withAccess> | undefined][])(
    'returns the access to %s',
    async (_name, options, expected) => {
      const { provider } = setup(options);
      await expect(provider?.getArtifactWithAccess({ artifact_id: 'art-1' })).resolves.toEqual(expected);
    },
  );

  it("lists a page of the user's readable artifacts in the tool's output shape", async () => {
    const { provider, listArtifacts } = setup({ existing: artifactRecord(), nextPageToken: 'page-3' });

    await expect(provider?.listArtifacts({ limit: 3, page_token: 'page-2' })).resolves.toEqual({
      ok: true,
      page: {
        artifacts: [
          {
            artifact_id: 'art-1',
            name: 'Report',
            created_by_subject: { subject_display_name: 'User' },
            files_metadata: { is_dir: false, total_bytes: 5, entry_point: 'index.html' },
            created_at: '2026-11-26T00:00:00.000Z',
            updated_at: '2026-11-26T00:00:00.000Z',
          },
        ],
        next_page_token: 'page-3',
      },
    });
    expect(listArtifacts.mock.calls).toStrictEqual([
      [{ ...LIST_CALLER, name: undefined, limit: 3, page_token: 'page-2' }],
    ]);
  });

  it('lists the first page without a page token and returns a null token on the last page', async () => {
    const { provider, listArtifacts } = setup();

    await expect(provider?.listArtifacts({ limit: 25, page_token: null })).resolves.toEqual({
      ok: true,
      page: { artifacts: [], next_page_token: null },
    });
    expect(listArtifacts.mock.calls).toStrictEqual([
      [{ ...LIST_CALLER, name: undefined, limit: 25, page_token: undefined }],
    ]);
  });

  it('reports an invalid page token and rethrows other store errors', async () => {
    await expect(
      setup({ listError: new InvalidPageTokenError('bogus') }).provider?.listArtifacts({
        limit: 25,
        page_token: 'bogus',
      }),
    ).resolves.toEqual({ ok: false, error: 'invalid_page_token' });
    await expect(
      setup({ listError: new Error('db down') }).provider?.listArtifacts({ limit: 25, page_token: null }),
    ).rejects.toThrow('db down');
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

  it("renames the user's artifact and returns it in the update API's shape", async () => {
    const { provider, updateArtifact } = setup({ existing: artifactRecord() });

    await expect(provider?.updateArtifact({ artifact_id: 'art-1', name: 'Renamed' })).resolves.toEqual({
      id: 'art-1',
      name: 'Renamed',
      created_by_subject: SUBJECT,
      files_metadata: { is_dir: false, size_bytes: 5, entry_point: 'index.html' },
      created_at: '2026-11-26T00:00:00.000Z',
      updated_at: '2026-11-26T00:00:00.000Z',
    });
    expect(updateArtifact).toHaveBeenCalledWith({
      tenant_id: 't1',
      id: 'art-1',
      name: 'Renamed',
    });
  });

  it('is undefined when the store updates no artifact', async () => {
    await expect(setup().provider?.updateArtifact({ artifact_id: 'art-1', name: 'Renamed' })).resolves.toBeUndefined();
  });
});

describe('resolveAttachedArtifacts', () => {
  const attach = (...artifactIds: string[]): CreateTurnUserMessage[] => [
    {
      type: 'user.message',
      content: [
        { type: 'text', text: 'Update it' },
        ...artifactIds.map(artifact_id => ({ type: 'artifact' as const, artifact_id })),
      ],
    },
  ];

  it.each([
    ['own', { existing: artifactRecord() }],
    [
      'team-viewable',
      {
        existing: artifactRecord({ created_by_subject: { ...SUBJECT, subject_id: 'u2' } }),
        teamRole: 'artifact-viewer',
      },
    ],
  ] satisfies [string, Parameters<typeof setup>[0]][])(
    'adds the stored name of an %s artifact',
    async (_name, options) => {
      const { provider } = setup(options);

      await expect(
        resolveAttachedArtifacts({ messages: attach('art-1'), artifactsProvider: provider }),
      ).resolves.toEqual([
        {
          type: 'user.message',
          content: [
            { type: 'text', text: 'Update it' },
            { type: 'artifact', name: 'Report', artifact_id: 'art-1' },
          ],
        },
      ]);
    },
  );

  it.each([
    ['a missing artifact', undefined],
    ["another user's ungranted artifact", artifactRecord({ created_by_subject: { ...SUBJECT, subject_id: 'u2' } })],
  ])('rejects %s as not found', async (_name, existing) => {
    const { provider } = setup(existing === undefined ? {} : { existing });

    await expect(
      resolveAttachedArtifacts({ messages: attach('art-1'), artifactsProvider: provider }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('rejects artifacts when artifacts are off', async () => {
    await expect(
      resolveAttachedArtifacts({ messages: attach('art-1'), artifactsProvider: undefined }),
    ).rejects.toMatchObject({ status: 422 });
  });
});
