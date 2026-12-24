import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { Kysely } from 'kysely';
import { createRoleAssignmentsRouter } from '../../../src/apis/roleAssignments';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import { TRUEFOUNDRY_VIRTUAL_ACCOUNT_SUBJECT_TYPE, type RequestContext } from '../../../src/auth/identity';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteArtifactStore } from '../../../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import type { Database } from '../../../src/db/sqlite/types';
import type { ITeamStore } from '../../../src/db/teamStore';
import type { IUserStore } from '../../../src/db/userStore';
import type { IVirtualAccountStore } from '../../../src/db/virtualAccountStore';
import { ListRoleAssignmentsResponseSchema } from '../../../src/schemas/roleAssignment';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const TENANT = 'default';
const SESSION_ID = 'creator-session';
const ARTIFACT_ID = 'shared-artifact';
const CALLER_HEADER = 'x-test-caller';
const CALLER_TYPE_HEADER = 'x-test-caller-type';

function contextFor(input: { id: string; type: string }): RequestContext {
  return {
    tenant_id: TENANT,
    subject: { ...input, display_name: input.id },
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

const virtualAccountStore: IVirtualAccountStore = {
  getVirtualAccountsByIds: ({ ids }) =>
    Promise.resolve(ids.includes('bot') ? [{ id: 'bot', display_name: 'Build Bot' }] : []),
};

describe('role assignments API', () => {
  let db: Kysely<Database>;
  let app: OpenAPIHono;
  let accessControlStore: SqliteAccessControlStore;

  function callerHeaders(caller: string): Record<string, string> {
    const [type, id] = caller.startsWith('va:')
      ? [TRUEFOUNDRY_VIRTUAL_ACCOUNT_SUBJECT_TYPE, caller.slice(3)]
      : ['user', caller];
    return { [CALLER_HEADER]: id, [CALLER_TYPE_HEADER]: type };
  }

  function list(caller: string, query: string): Promise<Response> {
    return Promise.resolve(app.request(`/?${query}`, { headers: callerHeaders(caller) }));
  }

  function update(caller: string, body: unknown): Promise<Response> {
    return Promise.resolve(
      app.request('/', {
        method: 'POST',
        headers: { ...callerHeaders(caller), 'content-type': 'application/json' },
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
    accessControlStore = new SqliteAccessControlStore(db);
    const artifactStore = new SqliteArtifactStore(db);
    app = mountWithErrorHandler(
      createRoleAssignmentsRouter({
        authorizer: new TrueForgeAuthorizer(),
        accessControlStore,
        resourceStores: { artifact: artifactStore },
        teamStore,
        userStore,
        virtualAccountStore,
        withTransaction: callback => db.transaction().execute(callback),
        resolveRequestContext: (c: Context) =>
          contextFor({ id: c.req.header(CALLER_HEADER) ?? 'owner', type: c.req.header(CALLER_TYPE_HEADER) ?? 'user' }),
      }),
    );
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

  it('lists artifact subjects with their role and display name', async () => {
    await update('owner', {
      grant: [artifactGrant('alice', 'artifact-viewer'), artifactGrant(TENANT, 'artifact-editor', 'tenant')],
    });

    const response = await list('owner', `resource_type=artifact&resource_id=${ARTIFACT_ID}`);
    expect(response.status).toBe(200);
    const body = ListRoleAssignmentsResponseSchema.parse(await response.json());
    expect(
      body.data
        .map(({ subject, role }) => [subject.subject_type, subject.subject_id, subject.subject_display_name, role])
        .sort(),
    ).toEqual([
      ['tenant', TENANT, TENANT, 'artifact-editor'],
      ['user', 'alice', 'Alice', 'artifact-viewer'],
    ]);
  });

  it('lists artifact subjects to anyone who can read the artifact', async () => {
    await update('owner', { grant: [artifactGrant('alice', 'artifact-viewer')] });

    const response = await list('alice', `resource_type=artifact&resource_id=${ARTIFACT_ID}`);
    expect(response.status).toBe(200);
    expect(ListRoleAssignmentsResponseSchema.parse(await response.json()).data).toHaveLength(1);
  });

  it('shows team and virtual account names and falls back to the id for unknown subjects', async () => {
    await update('owner', {
      grant: [
        artifactGrant('eng', 'artifact-viewer', 'team'),
        artifactGrant('bot', 'artifact-editor', 'virtual_account'),
      ],
    });
    // Subjects removed after their grant was stored.
    await accessControlStore.createRoleGrants({
      tenant_id: TENANT,
      grants: [
        {
          resource_type: 'artifact',
          resource_id: ARTIFACT_ID,
          subject: { subject_type: 'team', subject_id: 'gone' },
          role: 'artifact-viewer',
        },
        {
          resource_type: 'artifact',
          resource_id: ARTIFACT_ID,
          subject: { subject_type: 'virtual_account', subject_id: 'old-bot' },
          role: 'artifact-viewer',
        },
      ],
    });

    const body = ListRoleAssignmentsResponseSchema.parse(
      await (await list('owner', `resource_type=artifact&resource_id=${ARTIFACT_ID}`)).json(),
    );
    expect(body.data.map(({ subject }) => [subject.subject_type, subject.subject_display_name]).sort()).toEqual([
      ['team', 'Engineering'],
      ['team', 'gone'],
      ['virtual_account', 'Build Bot'],
      ['virtual_account', 'old-bot'],
    ]);
  });

  it('grants, lists and revokes a role for an agent', async () => {
    expect((await update('owner', { grant: [artifactGrant('agent-1', 'artifact-editor', 'agent')] })).status).toBe(200);

    const body = ListRoleAssignmentsResponseSchema.parse(
      await (await list('owner', `resource_type=artifact&resource_id=${ARTIFACT_ID}`)).json(),
    );
    expect(body.data.map(({ subject, role }) => [subject.subject_type, subject.subject_display_name, role])).toEqual([
      ['agent', 'agent-1', 'artifact-editor'],
    ]);

    const revoke = [{ subject_id: 'agent-1', resource_id: ARTIFACT_ID }];
    expect((await update('owner', { revoke })).status).toBe(200);
    expect(await artifactRoles()).toEqual([]);
  });

  it('lets a virtual account caller list and manage through its granted role', async () => {
    await update('owner', { grant: [artifactGrant('bot', 'artifact-manager', 'virtual_account')] });

    expect((await list('va:bot', `resource_type=artifact&resource_id=${ARTIFACT_ID}`)).status).toBe(200);
    expect((await update('va:bot', { grant: [artifactGrant('alice', 'artifact-viewer')] })).status).toBe(200);
    expect((await list('va:other-bot', `resource_type=artifact&resource_id=${ARTIFACT_ID}`)).status).toBe(404);
    expect(await artifactRoles()).toEqual([
      ['user', 'alice', 'artifact-viewer'],
      ['virtual_account', 'bot', 'artifact-manager'],
    ]);
  });

  it('answers 404 when the caller cannot read the artifact', async () => {
    expect((await list('carol', `resource_type=artifact&resource_id=${ARTIFACT_ID}`)).status).toBe(404);
    expect((await list('owner', 'resource_type=artifact&resource_id=missing')).status).toBe(404);
  });

  it('rejects an invalid page token', async () => {
    const response = await list('owner', `resource_type=artifact&resource_id=${ARTIFACT_ID}&page_token=bogus`);
    expect(response.status).toBe(400);
  });

  it('rejects session resources', async () => {
    expect((await list('owner', `resource_type=session&resource_id=${SESSION_ID}`)).status).toBe(400);
    const sessionGrant = {
      ...artifactGrant('alice', 'session-viewer'),
      resource: { resource_type: 'session', resource_id: SESSION_ID },
    };
    expect((await update('owner', { grant: [sessionGrant] })).status).toBe(400);
  });

  describe('update', () => {
    it('grants and revokes roles in one request', async () => {
      await update('owner', { grant: [artifactGrant('bob', 'artifact-viewer')] });

      const response = await update('owner', {
        grant: [artifactGrant('alice', 'artifact-editor'), artifactGrant(TENANT, 'artifact-viewer', 'tenant')],
        revoke: [{ subject_id: 'bob', resource_id: ARTIFACT_ID }],
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({});
      expect(await artifactRoles()).toEqual([
        ['tenant', TENANT, 'artifact-viewer'],
        ['user', 'alice', 'artifact-editor'],
      ]);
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
