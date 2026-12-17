import type { OpenAPIHono } from '@hono/zod-openapi';
import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import type { Kysely } from 'kysely';
import { createPermissionsRouter } from '../../../src/apis/permissions';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteArtifactStore } from '../../../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteScheduleStore } from '../../../src/db/sqlite/schedule-store/SqliteScheduleStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import type { Database } from '../../../src/db/sqlite/types';
import { EmptyTeamStore } from '../../../src/db/teamStore';
import { ListPermissionsResponseSchema } from '../../../src/schemas/permissions';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const { tenant_id: TENANT, subject } = STANDALONE_REQUEST_CONTEXT;
const CALLER = { subject_id: subject.id, subject_type: subject.type, subject_display_name: subject.display_name };

describe('list permissions API', () => {
  let db: Kysely<Database>;
  let app: OpenAPIHono;

  function listPermissions(body: unknown): Promise<Response> {
    return Promise.resolve(
      app.request('/list-permissions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  }

  beforeEach(async () => {
    db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    const sessionStore = new SqliteSessionStore(db);
    const artifactStore = new SqliteArtifactStore(db);
    app = mountWithErrorHandler(
      createPermissionsRouter({
        authorizer: new TrueForgeAuthorizer(),
        resolveAgentStore: () => new SqliteAgentStore(db),
        scheduleStore: new SqliteScheduleStore(db),
        sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
        sessionStore,
        artifactStore,
        accessControlStore: new SqliteAccessControlStore(db),
        teamStore: new EmptyTeamStore(),
        resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      }),
    );
    await sessionStore.createSession({
      tenant_id: TENANT,
      session_id: 's1',
      created_by_subject: CALLER,
      agent: {
        type: 'inline',
        spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'test-provider/test-model' }, instructions: 't' }),
      },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });
    await artifactStore.createVersion({
      tenant_id: TENANT,
      artifact_id: 'a1',
      name: 'Report',
      files_metadata: { entry_point: 'index.html', total_bytes: 1, root_path: 'uploads/a1' },
      created_by_subject: CALLER,
      created_by_session_id: 's1',
      created_by_agent_id: null,
    });
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('returns one entry per requested resource type, in request order', async () => {
    const response = await listPermissions({
      resources: [
        { resource_type: 'session', resource_ids: ['s1', 'missing'] },
        { resource_type: 'artifact', resource_ids: ['a1'] },
        { resource_type: 'tenant', resource_ids: [] },
      ],
    });

    expect(response.status).toBe(200);
    expect(ListPermissionsResponseSchema.parse(await response.json())).toEqual({
      data: [
        { type: 'session', permissions: { s1: ['USE', 'MANAGE', 'DELETE'], missing: [] } },
        { type: 'artifact', permissions: { a1: ['READ', 'WRITE', 'MANAGE'] } },
        { type: 'tenant', permissions: { agent: ['CREATE'], sandbox_environment: ['CREATE'] } },
      ],
    });
  });

  it('rejects an empty resources list', async () => {
    expect((await listPermissions({ resources: [] })).status).toBe(400);
  });
});
