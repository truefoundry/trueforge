import { MAX_ARTIFACT_NAME_LENGTH, type IObjectStore } from '@truefoundry/trueforge-core/core';
import { createArtifactsRouter } from '../../../src/apis/artifacts';
import {
  createdBySubjectFromRequestContext,
  STANDALONE_REQUEST_CONTEXT,
  type RequestContext,
} from '../../../src/auth/identity';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteArtifactStore } from '../../../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import {
  GetArtifactResponseSchema,
  ListArtifactFilesResponseSchema,
  ListArtifactsResponseSchema,
  UpdateArtifactResponseSchema,
} from '../../../src/schemas/artifact';
import { newId } from '../../../src/utils/id';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const ROOT_PATH = 'artifacts/default/report/p1';
const STORED_OBJECTS = [
  { relative_path: `${ROOT_PATH}/data/a.csv`, size_bytes: 3 },
  { relative_path: `${ROOT_PATH}/data/sub/b.csv`, size_bytes: 4 },
  { relative_path: `${ROOT_PATH}/index.html`, size_bytes: 10 },
  { relative_path: `${ROOT_PATH}/style.css`, size_bytes: 5 },
];
const OBJECT_STORE: IObjectStore = {
  presignPut: () => Promise.reject(new Error('unused')),
  presignGet: ({ relative_path }) => Promise.resolve(`https://s3.test/${relative_path}`),
  listObjects: ({ prefix }) => Promise.resolve(STORED_OBJECTS.filter(o => o.relative_path.startsWith(prefix))),
};

describe('artifacts router', () => {
  let app: ReturnType<typeof mountWithErrorHandler>;
  let artifactStore: SqliteArtifactStore;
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

  beforeAll(async () => {
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    artifactStore = new SqliteArtifactStore(db);
    const mine = {
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
    };
    const report = await artifactStore.createArtifact({
      id: newId(),
      ...mine,
      name: 'Q3 Report',
      created_by_session_id: 'session-1',
      created_by_agent_id: 'agent-1',
    });
    reportId = report.id;
    await artifactStore.createVersion({
      ...mine,
      artifact_id: reportId,
      files_metadata: { entry_point: 'index.html', total_bytes: 22, root_path: ROOT_PATH },
      created_by_session_id: 'session-1',
      created_by_agent_id: 'agent-1',
    });
    const roadmap = await artifactStore.createArtifact({
      id: newId(),
      ...mine,
      name: 'Roadmap',
      created_by_session_id: 'session-2',
      created_by_agent_id: null,
    });
    roadmapId = roadmap.id;
    const notMine = await artifactStore.createArtifact({
      id: newId(),
      ...mine,
      name: 'not mine',
      created_by_subject: { ...mine.created_by_subject, subject_id: 'someone-else' },
      created_by_session_id: 'session-1',
      created_by_agent_id: 'agent-1',
    });
    notMineId = notMine.id;
    app = mountWithErrorHandler(
      createArtifactsRouter({
        artifactStore,
        resolveObjectStore: () => OBJECT_STORE,
        resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      }),
    );
  });

  async function listFiles(query: string) {
    const response = await app.request(`/${reportId}/files${query}`);
    expect(response.status).toBe(200);
    return ListArtifactFilesResponseSchema.parse(await response.json()).data;
  }

  it('gets an artifact with its latest entry point', async () => {
    const response = await app.request(`/${reportId}`);
    expect(response.status).toBe(200);
    const { data } = GetArtifactResponseSchema.parse(await response.json());
    expect(data).toEqual(expect.objectContaining({ id: reportId, name: 'Q3 Report', entry_point: 'index.html' }));
    const roadmap = GetArtifactResponseSchema.parse(await (await app.request(`/${roadmapId}`)).json());
    expect(roadmap.data.entry_point).toBeNull();
    expect((await app.request(`/${notMineId}`)).status).toBe(403);
    expect((await app.request('/missing')).status).toBe(404);
  });

  it('lists one directory of the latest version with download URLs for files', async () => {
    expect(await listFiles('')).toEqual([
      { path: 'data/', is_dir: true, s3_url: null, file_size: null },
      { path: 'index.html', is_dir: false, s3_url: `https://s3.test/${ROOT_PATH}/index.html`, file_size: 10 },
      { path: 'style.css', is_dir: false, s3_url: `https://s3.test/${ROOT_PATH}/style.css`, file_size: 5 },
    ]);
    const nested = [
      { path: 'data/a.csv', is_dir: false, s3_url: `https://s3.test/${ROOT_PATH}/data/a.csv`, file_size: 3 },
      { path: 'data/sub/', is_dir: true, s3_url: null, file_size: null },
    ];
    expect(await listFiles('?path=data/')).toEqual(nested);
    expect(await listFiles('?path=data')).toEqual(nested);
  });

  it('rejects file paths that are absolute or leave the artifact', async () => {
    for (const path of ['/data/', '../x/', 'data/../x', 'data//sub', 'a\\b']) {
      expect((await app.request(`/${reportId}/files?path=${encodeURIComponent(path)}`)).status).toBe(400);
    }
  });

  it('returns 404 for files of a missing path, an artifact without versions, or without an object store', async () => {
    expect((await app.request(`/${reportId}/files?path=missing/`)).status).toBe(404);
    expect((await app.request(`/${reportId}/files?path=index.html`)).status).toBe(404);
    expect((await app.request(`/${roadmapId}/files`)).status).toBe(404);
    expect((await app.request(`/${notMineId}/files`)).status).toBe(403);
    const noStore = mountWithErrorHandler(
      createArtifactsRouter({
        artifactStore,
        resolveObjectStore: () => undefined,
        resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      }),
    );
    expect((await noStore.request(`/${reportId}/files`)).status).toBe(404);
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

  it('rejects an invalid page token', async () => {
    expect((await app.request('/?page_token=not-a-token')).status).toBe(400);
  });

  it("renames the caller's artifact", async () => {
    const artifact = await artifactStore.createArtifact({
      id: newId(),
      tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
      name: 'Draft',
      created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
      created_by_session_id: 'session-3',
      created_by_agent_id: null,
    });

    const response = await update({ id: artifact.id, body: { name: '  Final  ' } });
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toEqual({
      data: {
        id: artifact.id,
        name: 'Final',
        created_by_subject: artifact.created_by_subject,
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

  describe('access control', () => {
    function appAs(context: RequestContext) {
      return mountWithErrorHandler(
        createArtifactsRouter({
          artifactStore,
          resolveObjectStore: () => OBJECT_STORE,
          resolveRequestContext: () => context,
        }),
      );
    }
    // Standalone context carries an admin role, so this also checks that admins get no special access.
    const otherUser: RequestContext = {
      ...STANDALONE_REQUEST_CONTEXT,
      subject: { ...STANDALONE_REQUEST_CONTEXT.subject, id: 'someone-else' },
    };
    const otherTenant: RequestContext = { ...STANDALONE_REQUEST_CONTEXT, tenant_id: 'other-tenant' };

    it('returns 403 for update by a user who is not the creator, leaving the name unchanged', async () => {
      expect((await update({ target: appAs(otherUser), id: reportId, body: { name: 'Hijacked' } })).status).toBe(403);
      expect(await listTitles('name=report')).toEqual(['Q3 Report']);
    });

    it('returns 404 for update when the tenant does not match, leaving the name unchanged', async () => {
      expect((await update({ target: appAs(otherTenant), id: reportId, body: { name: 'Moved' } })).status).toBe(404);
      expect(await listTitles('name=report')).toEqual(['Q3 Report']);
    });
  });
});
