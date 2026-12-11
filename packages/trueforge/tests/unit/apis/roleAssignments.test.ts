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
import type { IUserStore } from '../../../src/db/userStore';
import { ListRoleAssignmentsResponseSchema } from '../../../src/schemas/roleAssignment';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const TENANT = 'default';
const SESSION_ID = 'shared-session';
const CALLER_HEADER = 'x-test-caller';

function contextFor(caller: string): RequestContext {
  return {
    tenant_id: TENANT,
    subject: { id: caller, type: 'user', display_name: caller },
    roles: [],
    user_credential: null,
  };
}

const userStore: IUserStore = {
  supportsUserLookup: true,
  listUsers: () => Promise.resolve({ data: [], total: 0 }),
  getUsersByIds: () => Promise.resolve([{ id: 'alice', display_name: 'Alice', email: 'alice@example.com' }]),
};

describe('role assignments API', () => {
  let db: Kysely<Database>;
  let app: OpenAPIHono;
  let accessControlStore: SqliteAccessControlStore;

  function list(caller: string, query: string): Promise<Response> {
    return Promise.resolve(app.request(`/?${query}`, { headers: { [CALLER_HEADER]: caller } }));
  }

  beforeEach(async () => {
    db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    const sessionStore = new SqliteSessionStore(db);
    accessControlStore = new SqliteAccessControlStore(db);
    app = mountWithErrorHandler(
      createRoleAssignmentsRouter({
        authorizer: new TrueForgeAuthorizer(),
        accessControlStore,
        artifactStore: new SqliteArtifactStore(db),
        sessionStore,
        userStore,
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
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('lists subjects with their role and display name to anyone who can read the resource', async () => {
    for (const caller of ['owner', 'alice', 'carol']) {
      const response = await list(caller, `resource_type=session&resource_id=${SESSION_ID}`);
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
    }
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
});
