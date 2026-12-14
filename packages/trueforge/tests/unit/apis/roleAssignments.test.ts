import type { OpenAPIHono } from '@hono/zod-openapi';
import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import type { Kysely } from 'kysely';
import { createRoleAssignmentsRouter } from '../../../src/apis/roleAssignments';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import type { RequestContext } from '../../../src/auth/identity';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteArtifactStore } from '../../../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import type { Database } from '../../../src/db/sqlite/types';
import type { ITeamStore } from '../../../src/db/teamStore';
import type { IUserStore } from '../../../src/db/userStore';
import { ListRoleAssignmentsResponseSchema } from '../../../src/schemas/roleAssignment';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const TENANT = 'default';
const SESSION_ID = 'shared-session';
const ARTIFACT_ID = 'shared-artifact';
const CALLER_HEADER = 'x-test-caller';

function contextFor(caller: string): RequestContext {
  return {
    tenant_id: TENANT,
    subject: { id: caller, type: 'user', display_name: caller },
    roles: [],
    user_credential: null,
  };
}

const USERS = [
  { id: 'alice', display_name: 'Alice', email: 'alice@example.com' },
  { id: 'bob', display_name: 'Bob', email: 'bob@example.com' },
];

const userStore: IUserStore = {
  supportsUserLookup: true,
  listUsers: () => Promise.resolve({ data: [], total: 0 }),
  getUsersByIds: ({ ids }) => Promise.resolve(USERS.filter(user => ids.includes(user.id))),
};

const teamStore: ITeamStore = {
  getCallerTeamIds: () => Promise.resolve([]),
  getTeamsByIds: ({ ids }) => Promise.resolve(ids.includes('eng') ? [{ id: 'eng', display_name: 'Engineering' }] : []),
};

describe('role assignments API', () => {
  let db: Kysely<Database>;
  let app: OpenAPIHono;
  let accessControlStore: SqliteAccessControlStore;

  function list(caller: string, query: string): Promise<Response> {
    return Promise.resolve(app.request(`/?${query}`, { headers: { [CALLER_HEADER]: caller } }));
  }

  function update(caller: string, body: unknown): Promise<Response> {
    return Promise.resolve(
      app.request('/', {
        method: 'POST',
        headers: { [CALLER_HEADER]: caller, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  }

  async function artifactRoles(): Promise<string[][]> {
    const { data } = await accessControlStore.listResourceRoleGrants({
      tenant_id: TENANT,
      resource_type: 'artifact',
      resource_id: ARTIFACT_ID,
      limit: 50,
      page_token: undefined,
    });
    return data.map(grant => [grant.subject_type, grant.subject_id, grant.role]).sort();
  }

  function artifactGrant(subject_id: string, role: string, subject_type = 'user') {
    return {
      subject: { subject_type, subject_id },
      role,
      resource: { resource_type: 'artifact', resource_id: ARTIFACT_ID },
    };
  }

  beforeEach(async () => {
    db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    const sessionStore = new SqliteSessionStore(db);
    accessControlStore = new SqliteAccessControlStore(db);
    const artifactStore = new SqliteArtifactStore(db);
    app = mountWithErrorHandler(
      createRoleAssignmentsRouter({
        authorizer: new TrueForgeAuthorizer(),
        accessControlStore,
        artifactStore,
        sessionStore,
        teamStore,
        userStore,
        withTransaction: callback => db.transaction().execute(callback),
        resolveRequestContext: (c: Context) => contextFor(c.req.header(CALLER_HEADER) ?? 'owner'),
      }),
    );
    await sessionStore.createSession({
      tenant_id: TENANT,
      session_id: SESSION_ID,
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      agent: {
        type: 'inline',
        spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'test-provider/test-model' }, instructions: 't' }),
      },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });
    await accessControlStore.createAccessGrants({
      tenant_id: TENANT,
      session_id: SESSION_ID,
      subjects: [
        { subject_type: 'user', subject_id: 'alice' },
        { subject_type: 'tenant', subject_id: TENANT },
      ],
    });
    await artifactStore.createVersion({
      tenant_id: TENANT,
      artifact_id: ARTIFACT_ID,
      name: 'Report',
      files_metadata: { entry_point: 'index.html', total_bytes: 1, root_path: `uploads/${ARTIFACT_ID}` },
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      created_by_session_id: SESSION_ID,
      created_by_agent_id: null,
    });
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('lists session subjects with their role and display name only to session managers', async () => {
    const response = await list('owner', `resource_type=session&resource_id=${SESSION_ID}`);
    expect(response.status).toBe(200);
    const body = ListRoleAssignmentsResponseSchema.parse(await response.json());
    expect(
      body.data
        .map(({ subject, role }) => [subject.subject_type, subject.subject_id, subject.subject_display_name, role])
        .sort(),
    ).toEqual([
      ['tenant', TENANT, TENANT, 'session-viewer'],
      ['user', 'alice', 'Alice', 'session-viewer'],
    ]);
    for (const viewer of ['alice', 'carol']) {
      expect((await list(viewer, `resource_type=session&resource_id=${SESSION_ID}`)).status).toBe(403);
    }
  });

  it('lists artifact subjects to anyone who can read the artifact', async () => {
    await update('owner', { grant: [artifactGrant('alice', 'artifact-viewer')] });

    const response = await list('alice', `resource_type=artifact&resource_id=${ARTIFACT_ID}`);
    expect(response.status).toBe(200);
    expect(ListRoleAssignmentsResponseSchema.parse(await response.json()).data).toHaveLength(1);
  });

  it('shows team names and falls back to the id for other subjects', async () => {
    await update('owner', {
      grant: [
        artifactGrant('eng', 'artifact-viewer', 'team'),
        artifactGrant('gone', 'artifact-viewer', 'team'),
        artifactGrant('bot', 'artifact-editor', 'virtual_account'),
      ],
    });

    const body = ListRoleAssignmentsResponseSchema.parse(
      await (await list('owner', `resource_type=artifact&resource_id=${ARTIFACT_ID}`)).json(),
    );
    expect(body.data.map(({ subject }) => [subject.subject_type, subject.subject_display_name]).sort()).toEqual([
      ['team', 'Engineering'],
      ['team', 'gone'],
      ['virtual_account', 'bot'],
    ]);
  });

  it('answers 404 when the caller cannot read the resource', async () => {
    await accessControlStore.deleteAccessGrants({
      tenant_id: TENANT,
      session_id: SESSION_ID,
      subjects: [{ subject_type: 'tenant', subject_id: TENANT }],
    });

    expect((await list('carol', `resource_type=session&resource_id=${SESSION_ID}`)).status).toBe(404);
    expect((await list('owner', 'resource_type=artifact&resource_id=missing')).status).toBe(404);
  });

  it('rejects an invalid page token', async () => {
    const response = await list('owner', `resource_type=session&resource_id=${SESSION_ID}&page_token=bogus`);
    expect(response.status).toBe(400);
  });

  describe('update', () => {
    it('grants and revokes roles in one request', async () => {
      const response = await update('owner', {
        grant: [artifactGrant('alice', 'artifact-editor'), artifactGrant(TENANT, 'artifact-viewer', 'tenant')],
        revoke: [{ subject_id: TENANT, resource_id: SESSION_ID }],
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({});
      expect(await artifactRoles()).toEqual([
        ['tenant', TENANT, 'artifact-viewer'],
        ['user', 'alice', 'artifact-editor'],
      ]);
      const sessionGrants = await accessControlStore.listAccessGrants({ tenant_id: TENANT, session_ids: [SESSION_ID] });
      expect(sessionGrants.map(grant => grant.subject_id)).toEqual(['alice']);
    });

    it('answers with the status of a rejected change', async () => {
      await update('owner', { grant: [artifactGrant('alice', 'artifact-viewer')] });

      expect((await update('owner', { grant: [artifactGrant('alice', 'artifact-editor')] })).status).toBe(409);
      expect((await update('alice', { grant: [artifactGrant('bob', 'artifact-viewer')] })).status).toBe(403);
      expect((await update('owner', { grant: [artifactGrant('nobody', 'artifact-viewer')] })).status).toBe(422);
      expect((await update('owner', { grant: [artifactGrant('bob', 'site-admin')] })).status).toBe(400);
      expect((await update('owner', {})).status).toBe(400);
      expect(await artifactRoles()).toEqual([['user', 'alice', 'artifact-viewer']]);
    });
  });
});
