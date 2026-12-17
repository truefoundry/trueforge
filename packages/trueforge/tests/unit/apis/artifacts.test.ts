import { S3Client } from '@aws-sdk/client-s3';
import type { Subject } from '@truefoundry/trueforge-core/agent-session';
import { MAX_ARTIFACT_NAME_LENGTH, type ObjectStoreEntry } from '@truefoundry/trueforge-core/core';
import { createArtifactsRouter } from '../../../src/apis/artifacts';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import {
  createdBySubjectFromRequestContext,
  STANDALONE_REQUEST_CONTEXT,
  type RequestContext,
} from '../../../src/auth/identity';
import configuration from '../../../src/config';
import type { RoleGrantSubject } from '../../../src/db/accessControlStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteArtifactStore } from '../../../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import type { ITeamStore } from '../../../src/db/teamStore';
import { S3ObjectStore } from '../../../src/objectStore/S3ObjectStore';
import type { ResolveObjectStore } from '../../../src/resolvers';
import {
  GetArtifactResponseSchema,
  ListArtifactFilesResponseSchema,
  ListArtifactsResponseSchema,
  UpdateArtifactResponseSchema,
} from '../../../src/schemas/artifact';
import type { Role } from '../../../src/schemas/roles';
import { newId } from '../../../src/utils/id';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const ROOT_PATH = 'artifacts/default/report/p1';
const LAST_MODIFIED = '2026-01-01T00:00:00.000Z';
const DIRECTORIES: Record<string, ObjectStoreEntry[]> = {
  [`${ROOT_PATH}/`]: [
    { is_dir: true, relative_path: `${ROOT_PATH}/data/`, size_bytes: null, last_modified: null },
    { is_dir: false, relative_path: `${ROOT_PATH}/index.html`, size_bytes: 10, last_modified: LAST_MODIFIED },
    { is_dir: false, relative_path: `${ROOT_PATH}/style.css`, size_bytes: 5, last_modified: LAST_MODIFIED },
  ],
  [`${ROOT_PATH}/data/`]: [
    { is_dir: true, relative_path: `${ROOT_PATH}/data/sub/`, size_bytes: null, last_modified: null },
    { is_dir: false, relative_path: `${ROOT_PATH}/data/a.csv`, size_bytes: 3, last_modified: LAST_MODIFIED },
  ],
};
function createObjectStore() {
  const store = new S3ObjectStore({
    client: new S3Client({ region: 'us-east-1', credentials: { accessKeyId: 'AKIAFAKE', secretAccessKey: 'fake' } }),
    bucket: 'bucket',
    prefix: '',
    presignTtlSeconds: 300,
  });
  jest
    .spyOn(store, 'presignGet')
    .mockImplementation(({ relative_path }) => Promise.resolve(`https://s3.test/${relative_path}`));
  jest
    .spyOn(store, 'listObjects')
    .mockImplementation(({ prefix, single_level }) =>
      single_level ? Promise.resolve(DIRECTORIES[prefix] ?? []) : Promise.reject(new Error('unused')),
    );
  return { store, deleteObjects: jest.spyOn(store, 'deleteObjects').mockResolvedValue() };
}
const { store: OBJECT_STORE, deleteObjects } = createObjectStore();

const TEAMS: ITeamStore = {
  getCallerTeamIds: ({ context }) => Promise.resolve(context.subject.id === 'team-member' ? ['eng'] : []),
  getTeamsByIds: () => Promise.resolve([]),
};

describe('artifacts router', () => {
  let app: ReturnType<typeof mountWithErrorHandler>;
  let artifactStore: SqliteArtifactStore;
  let accessControlStore: SqliteAccessControlStore;
  let reportId: string;
  let roadmapId: string;
  let notMineId: string;

  async function listTitles(query: string): Promise<string[]> {
    const response = await app.request(`/?${query}`);
    expect(response.status).toBe(200);
    return ListArtifactsResponseSchema.parse(await response.json())
      .data.map(a => a.name)
      .sort();
  }

  function update({
    target = app,
    id,
    body,
  }: {
    target?: ReturnType<typeof mountWithErrorHandler>;
    id: string;
    body: unknown;
  }) {
    return target.request(`/${id}/update`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async function createArtifact({
    name,
    created_by_subject = createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
    root_path,
    is_dir,
    total_bytes = 1,
  }: {
    name: string;
    created_by_subject?: Subject;
    root_path?: string;
    is_dir?: boolean;
    total_bytes?: number;
  }) {
    const id = newId();
    const tenant_id = STANDALONE_REQUEST_CONTEXT.tenant_id;
    await artifactStore.createVersion({
      tenant_id,
      artifact_id: id,
      name,
      files_metadata: {
        entry_point: 'index.html',
        total_bytes,
        root_path: root_path ?? `uploads/${id}`,
        ...(is_dir === undefined ? {} : { is_dir }),
      },
      created_by_subject,
      created_by_session_id: 'session-1',
      created_by_agent_id: null,
    });
    const artifact = await artifactStore.getArtifact({ tenant_id, id });
    if (artifact === undefined) {
      throw new Error('Expected artifact to be created');
    }
    return artifact;
  }

  const artifactsKeys = ['STANDALONE', 'ARTIFACTS_ENABLED', 'ARTIFACTS_TENANT_ALLOWLIST'] as const;
  const previousConfig = new Map(artifactsKeys.map(key => [key, Reflect.get(configuration, key)]));

  afterAll(() => {
    for (const [key, value] of previousConfig) {
      Reflect.set(configuration, key, value);
    }
  });

  beforeAll(async () => {
    Reflect.set(configuration, 'STANDALONE', false);
    Reflect.set(configuration, 'ARTIFACTS_ENABLED', true);
    Reflect.set(configuration, 'ARTIFACTS_TENANT_ALLOWLIST', []);
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    artifactStore = new SqliteArtifactStore(db);
    accessControlStore = new SqliteAccessControlStore(db);
    reportId = (await createArtifact({ name: 'Q3 Report', root_path: ROOT_PATH, is_dir: true, total_bytes: 18 })).id;
    roadmapId = (await createArtifact({ name: 'Roadmap' })).id;
    const notMine = await createArtifact({
      name: 'not mine',
      created_by_subject: {
        ...createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
        subject_id: 'someone-else',
      },
    });
    notMineId = notMine.id;
    app = appAs(STANDALONE_REQUEST_CONTEXT);
  });

  function appAs(context: RequestContext, resolveObjectStore: ResolveObjectStore = () => OBJECT_STORE) {
    return mountWithErrorHandler(
      createArtifactsRouter({
        authorizer: new TrueForgeAuthorizer(),
        accessControlStore,
        artifactStore,
        teamStore: TEAMS,
        resolveObjectStore,
        resolveRequestContext: () => context,
      }),
    );
  }

  async function listFiles(query: string) {
    const response = await app.request(`/${reportId}/files${query}`);
    expect(response.status).toBe(200);
    return ListArtifactFilesResponseSchema.parse(await response.json()).data;
  }

  it("gets an artifact with its latest version's files metadata", async () => {
    const response = await app.request(`/${reportId}`);
    expect(response.status).toBe(200);
    const { data } = GetArtifactResponseSchema.parse(await response.json());
    expect(data).toEqual(
      expect.objectContaining({
        id: reportId,
        name: 'Q3 Report',
        files_metadata: { is_dir: true, size_bytes: 18, entry_point: 'index.html' },
      }),
    );
    const notMine = await app.request(`/${notMineId}`);
    expect(notMine.status).toBe(403);
    expect(await notMine.json()).toEqual({ error: { message: 'You need READ access to this artifact.' } });
    expect((await app.request(`/${notMineId}/files`)).status).toBe(403);
    expect((await app.request('/missing')).status).toBe(404);
  });

  it('lists one directory of the latest version with download URLs for files', async () => {
    const top = await listFiles('');
    expect(top).toHaveLength(3);
    expect(top).toEqual(
      expect.arrayContaining([
        { path: 'data/', is_dir: true, s3_url: null, size_bytes: null, last_modified: null },
        {
          path: 'index.html',
          is_dir: false,
          s3_url: `https://s3.test/${ROOT_PATH}/index.html`,
          size_bytes: 10,
          last_modified: LAST_MODIFIED,
        },
        {
          path: 'style.css',
          is_dir: false,
          s3_url: `https://s3.test/${ROOT_PATH}/style.css`,
          size_bytes: 5,
          last_modified: LAST_MODIFIED,
        },
      ]),
    );
    const nested = [
      { path: 'data/sub/', is_dir: true, s3_url: null, size_bytes: null, last_modified: null },
      {
        path: 'data/a.csv',
        is_dir: false,
        s3_url: `https://s3.test/${ROOT_PATH}/data/a.csv`,
        size_bytes: 3,
        last_modified: LAST_MODIFIED,
      },
    ];
    for (const path of ['data/', 'data']) {
      const listed = await listFiles(`?path=${path}`);
      expect(listed).toHaveLength(nested.length);
      expect(listed).toEqual(expect.arrayContaining(nested));
    }
  });

  it('rejects file paths that are absolute or leave the artifact', async () => {
    for (const path of ['/data/', '../x/', 'data/../x', 'data//sub', 'a\\b']) {
      expect((await app.request(`/${reportId}/files?path=${encodeURIComponent(path)}`)).status).toBe(400);
    }
  });

  it('rejects file paths longer than 512 characters', async () => {
    expect((await app.request(`/${reportId}/files?path=${'a'.repeat(513)}`)).status).toBe(400);
    expect((await app.request(`/${reportId}/files?path=${'a'.repeat(511)}/`)).status).toBe(404);
  });

  it('returns 404 for files of a missing path or a version without stored files', async () => {
    const missingPath = await app.request(`/${reportId}/files?path=missing/`);
    expect(missingPath.status).toBe(404);
    expect(await missingPath.text()).toContain('Path not found in the artifact: missing/');
    expect((await app.request(`/${reportId}/files?path=index.html`)).status).toBe(404);
    expect((await app.request(`/${roadmapId}/files`)).status).toBe(404);
  });

  it('returns 404 for files without an object store', async () => {
    const noStore = appAs(STANDALONE_REQUEST_CONTEXT, () => undefined);
    const response = await noStore.request(`/${reportId}/files`);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('Object store is not configured.');
  });

  it('returns 404 for files when artifacts are off for the tenant', async () => {
    Reflect.set(configuration, 'ARTIFACTS_TENANT_ALLOWLIST', ['other-tenant']);
    try {
      const response = await app.request(`/${reportId}/files`);
      expect(response.status).toBe(404);
      expect(await response.text()).toContain('Artifacts are not enabled for this tenant.');
    } finally {
      Reflect.set(configuration, 'ARTIFACTS_TENANT_ALLOWLIST', []);
    }
  });

  it("lists only the caller's artifacts with pagination", async () => {
    const first = ListArtifactsResponseSchema.parse(await (await app.request('/?limit=1')).json());
    expect(first.data).toHaveLength(1);
    const second = ListArtifactsResponseSchema.parse(
      await (await app.request(`/?limit=1&page_token=${first.pagination.next_page_token ?? ''}`)).json(),
    );
    expect([...first.data, ...second.data].map(a => a.name).sort()).toEqual(['Q3 Report', 'Roadmap']);
    expect([...first.data, ...second.data].find(a => a.name === 'Q3 Report')?.id).toBe(reportId);
  });

  it('filters by name substring', async () => {
    expect(await listTitles('name=report')).toEqual(['Q3 Report']);
  });

  it("sets files_metadata from the latest version's stored metadata, defaulting is_dir to false", async () => {
    const single = await createArtifact({ name: 'is-dir single', is_dir: false, total_bytes: 42 });
    const get = async (id: string) =>
      GetArtifactResponseSchema.parse(await (await app.request(`/${id}`)).json()).data.files_metadata;
    expect(await get(reportId)).toEqual({ is_dir: true, size_bytes: 18, entry_point: 'index.html' });
    expect(await get(single.id)).toEqual({ is_dir: false, size_bytes: 42, entry_point: 'index.html' });
    expect(await get(roadmapId)).toEqual({ is_dir: false, size_bytes: 1, entry_point: 'index.html' });
    const listed = ListArtifactsResponseSchema.parse(await (await app.request('/')).json()).data;
    expect(Object.fromEntries(listed.map(a => [a.id, [a.files_metadata.is_dir, a.files_metadata.size_bytes]]))).toEqual(
      expect.objectContaining({ [reportId]: [true, 18], [single.id]: [false, 42], [roadmapId]: [false, 1] }),
    );
  });

  it('rejects an invalid page token', async () => {
    expect((await app.request('/?page_token=not-a-token')).status).toBe(400);
  });

  it("renames the caller's artifact", async () => {
    const artifact = await createArtifact({ name: 'Draft' });

    const response = await update({ id: artifact.id, body: { name: '  Final  ' } });
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toEqual({
      data: {
        id: artifact.id,
        name: 'Final',
        created_by_subject: artifact.created_by_subject,
        files_metadata: { is_dir: false, size_bytes: 1, entry_point: 'index.html' },
        created_at: artifact.created_at,
        updated_at: expect.any(String),
      },
    });
    expect(UpdateArtifactResponseSchema.safeParse(body).success).toBe(true);
    expect((await update({ id: artifact.id, body: { name: '   ' } })).status).toBe(400);
    expect((await update({ id: artifact.id, body: { name: 'a|b' } })).status).toBe(400);
    expect((await update({ id: artifact.id, body: { name: ` ${'a'.repeat(MAX_ARTIFACT_NAME_LENGTH)}` } })).status).toBe(
      400,
    );
    const normalized = await update({ id: artifact.id, body: { name: '  a\u2029\u2029b  ' } });
    expect(normalized.status).toBe(200);
    expect(UpdateArtifactResponseSchema.parse(await normalized.json()).data.name).toBe('a b');
    expect((await update({ id: notMineId, body: { name: 'Taken' } })).status).toBe(403);
    expect((await update({ id: 'missing', body: { name: 'Gone' } })).status).toBe(404);
  });

  it("deletes the caller's artifact with its files", async () => {
    const artifact = await createArtifact({ name: 'Temp' });
    const response = await app.request(`/${artifact.id}`, { method: 'DELETE' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
    expect(deleteObjects).toHaveBeenCalledWith({
      prefix: `artifacts/${STANDALONE_REQUEST_CONTEXT.tenant_id}/${artifact.id}/`,
    });
    expect((await app.request(`/${artifact.id}`)).status).toBe(404);
    expect((await app.request(`/${artifact.id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('keeps the artifact when deleting its files fails', async () => {
    const artifact = await createArtifact({ name: 'Kept' });
    const { store: failingStore, deleteObjects: failingDelete } = createObjectStore();
    failingDelete.mockRejectedValue(new Error('object store down'));
    const failing = appAs(STANDALONE_REQUEST_CONTEXT, () => failingStore);
    expect((await failing.request(`/${artifact.id}`, { method: 'DELETE' })).status).toBe(500);
    expect((await app.request(`/${artifact.id}`)).status).toBe(200);
  });

  describe('access control', () => {
    // Standalone context carries an admin role, so this also checks that admins get no special access.
    const otherUser: RequestContext = {
      ...STANDALONE_REQUEST_CONTEXT,
      subject: { ...STANDALONE_REQUEST_CONTEXT.subject, id: 'someone-else' },
    };
    const otherTenant: RequestContext = { ...STANDALONE_REQUEST_CONTEXT, tenant_id: 'other-tenant' };

    it('returns 403 for update by a user without access, leaving the name unchanged', async () => {
      const response = await update({ target: appAs(otherUser), id: reportId, body: { name: 'Hijacked' } });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: { message: 'You need WRITE access to this artifact.' } });
      expect(await listTitles('name=report')).toEqual(['Q3 Report']);
    });

    it('returns 404 for update when the tenant does not match, leaving the name unchanged', async () => {
      expect((await update({ target: appAs(otherTenant), id: reportId, body: { name: 'Moved' } })).status).toBe(404);
      expect(await listTitles('name=report')).toEqual(['Q3 Report']);
    });

    describe('with granted roles', () => {
      const callerAs = (id: string, type = 'user'): RequestContext => ({
        ...otherUser,
        subject: { id, type, display_name: id },
      });
      const viewer = callerAs('viewer');
      const editor = callerAs('editor');
      const bot = callerAs('bot', 'serviceaccount');
      const teamMember = callerAs('team-member');
      const user = (subject_id: string): RoleGrantSubject => ({ subject_type: 'user', subject_id });

      beforeAll(async () => {
        await accessControlStore.createRoleGrants({
          tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
          grants: (
            [
              [user('viewer'), 'artifact-viewer'],
              [user('editor'), 'artifact-editor'],
              [{ subject_type: 'virtual_account', subject_id: 'bot' }, 'artifact-viewer'],
              [{ subject_type: 'team', subject_id: 'eng' }, 'artifact-viewer'],
            ] satisfies [RoleGrantSubject, Role][]
          ).map(([subject, role]) => ({ subject, role, resource_type: 'artifact', resource_id: roadmapId })),
        });
      });

      it('lets READ holders get an artifact and its files but not update it', async () => {
        for (const caller of [viewer, bot, teamMember]) {
          expect((await appAs(caller).request(`/${roadmapId}`)).status).toBe(200);
          expect((await appAs(caller).request(`/${reportId}`)).status).toBe(403);
          expect((await update({ target: appAs(caller), id: roadmapId, body: { name: 'Nope' } })).status).toBe(403);
        }
        // Roadmap has no stored files, so a READ holder reaches the files lookup instead of the access check.
        const files = async (id: string) => (await appAs(viewer).request(`/${id}/files`)).json();
        expect(await files(roadmapId)).toEqual({ error: { message: 'Path not found in the artifact: ' } });
        expect(await files(reportId)).toEqual({ error: { message: 'You need READ access to this artifact.' } });
      });

      it("lists artifacts granted to the caller, their teams or virtual account with the caller's own", async () => {
        const names = async (caller: RequestContext) =>
          ListArtifactsResponseSchema.parse(await (await appAs(caller).request('/')).json())
            .data.map(a => a.name)
            .sort();
        for (const caller of [viewer, editor, bot, teamMember]) {
          expect(await names(caller)).toEqual(['Roadmap']);
        }
        expect(await names(callerAs('bot'))).toEqual([]);
        expect(await names(otherUser)).toEqual(['not mine']);
        expect(await names(STANDALONE_REQUEST_CONTEXT)).toEqual(expect.arrayContaining(['Q3 Report', 'Roadmap']));
      });

      it('lets WRITE holders rename an artifact they did not create', async () => {
        const response = await update({ target: appAs(editor), id: roadmapId, body: { name: 'Roadmap v2' } });
        expect(response.status).toBe(200);
        expect(UpdateArtifactResponseSchema.parse(await response.json()).data.name).toBe('Roadmap v2');
        expect((await update({ id: roadmapId, body: { name: 'Roadmap' } })).status).toBe(200);
      });

      it('lets only MANAGE holders delete an artifact they did not create', async () => {
        const artifact = await createArtifact({ name: 'Shared' });
        await accessControlStore.createRoleGrants({
          tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
          grants: (
            [
              ['editor', 'artifact-editor'],
              ['manager', 'artifact-manager'],
            ] satisfies [string, Role][]
          ).map(([subject_id, role]) => ({
            subject: user(subject_id),
            role,
            resource_type: 'artifact',
            resource_id: artifact.id,
          })),
        });
        const remove = (caller: RequestContext) => appAs(caller).request(`/${artifact.id}`, { method: 'DELETE' });
        const denied = await remove(editor);
        expect(denied.status).toBe(403);
        expect(await denied.json()).toEqual({ error: { message: 'You need MANAGE access to this artifact.' } });
        expect((await remove(callerAs('manager'))).status).toBe(200);
        expect((await app.request(`/${artifact.id}`)).status).toBe(404);
      });
    });
  });
});
