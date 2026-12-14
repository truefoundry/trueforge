import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import type { Kysely, Transaction } from 'kysely';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import type { RequestContext } from '../../../src/auth/identity';
import {
  updateRoleGrants,
  type RoleGrant,
  type RoleGrantDeps,
  type RoleRevocation,
} from '../../../src/auth/roleGrants';
import type { RoleGrantSubject } from '../../../src/db/accessControlStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteArtifactStore } from '../../../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import type { Database } from '../../../src/db/sqlite/types';
import { EmptyTeamStore } from '../../../src/db/teamStore';
import type { IUserStore } from '../../../src/db/userStore';
import type { ResourceRole } from '../../../src/schemas/permissions';

const TENANT = 'default';
const SESSION_ID = 'shared-session';
const ARTIFACT_ID = 'shared-artifact';
const OWNER = { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' } as const;
const USERS = [
  { id: 'owner', display_name: 'Owner', email: 'owner@example.com' },
  { id: 'alice', display_name: 'Alice', email: 'alice@example.com' },
  { id: 'bob', display_name: 'Bob', email: 'bob@example.com' },
];

const userStore: IUserStore = {
  supportsUserLookup: true,
  listUsers: () => Promise.resolve({ data: [], total: 0 }),
  getUsersByIds: ({ ids }) => Promise.resolve(USERS.filter(user => ids.includes(user.id))),
};

function contextFor(caller: string): RequestContext {
  return {
    tenant_id: TENANT,
    subject: { id: caller, type: 'user', display_name: caller },
    roles: [],
    user_credential: null,
  };
}

function artifactGrant(input: { subject: RoleGrantSubject; role: ResourceRole }): RoleGrant {
  return { ...input, resource: { resource_type: 'artifact', resource_id: ARTIFACT_ID } };
}

function user(subject_id: string): RoleGrantSubject {
  return { subject_type: 'user', subject_id };
}

describe('updateRoleGrants', () => {
  let db: Kysely<Database>;
  let deps: RoleGrantDeps<Transaction<Database>>;
  let accessControlStore: SqliteAccessControlStore;

  function update(input: { caller: string; grants?: RoleGrant[]; revocations?: RoleRevocation[] }): Promise<void> {
    return updateRoleGrants({
      deps,
      context: contextFor(input.caller),
      grants: input.grants ?? [],
      revocations: input.revocations ?? [],
    });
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

  async function sessionSubjectIds(): Promise<string[]> {
    const grants = await accessControlStore.listAccessGrants({ tenant_id: TENANT, session_ids: [SESSION_ID] });
    return grants.map(grant => grant.subject_id).sort();
  }

  beforeEach(async () => {
    db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    const sessionStore = new SqliteSessionStore(db);
    const artifactStore = new SqliteArtifactStore(db);
    accessControlStore = new SqliteAccessControlStore(db);
    deps = {
      authorizer: new TrueForgeAuthorizer(),
      accessControlStore,
      artifactStore,
      sessionStore,
      teamStore: new EmptyTeamStore(),
      userStore,
      withTransaction: callback => db.transaction().execute(callback),
    };
    await sessionStore.createSession({
      tenant_id: TENANT,
      session_id: SESSION_ID,
      created_by_subject: OWNER,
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
      created_by_subject: OWNER,
      created_by_session_id: SESSION_ID,
      created_by_agent_id: null,
    });
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('grants roles on artifacts and sessions, storing a tenant subject as tenant-wide', async () => {
    await update({
      caller: 'owner',
      grants: [
        artifactGrant({ subject: user('alice'), role: 'artifact-editor' }),
        artifactGrant({ subject: { subject_type: 'team', subject_id: 'eng' }, role: 'artifact-viewer' }),
        artifactGrant({ subject: { subject_type: 'virtual_account', subject_id: 'bot' }, role: 'artifact-editor' }),
        artifactGrant({ subject: { subject_type: 'tenant', subject_id: TENANT }, role: 'artifact-viewer' }),
        {
          subject: user('bob'),
          role: 'session-viewer',
          resource: { resource_type: 'session', resource_id: SESSION_ID },
        },
      ],
    });

    expect(await artifactRoles()).toEqual([
      ['team', 'eng', 'artifact-viewer'],
      ['tenant', TENANT, 'artifact-viewer'],
      ['user', 'alice', 'artifact-editor'],
      ['virtual_account', 'bot', 'artifact-editor'],
    ]);
    expect(await sessionSubjectIds()).toEqual(['alice', 'bob', TENANT]);
  });

  it('changes a role only alongside a revoke of the existing one, and lets managers do it', async () => {
    await update({ caller: 'owner', grants: [artifactGrant({ subject: user('alice'), role: 'artifact-manager' })] });
    await update({ caller: 'alice', grants: [artifactGrant({ subject: user('bob'), role: 'artifact-viewer' })] });

    const editor = artifactGrant({ subject: user('bob'), role: 'artifact-editor' });
    await expect(update({ caller: 'alice', grants: [editor] })).rejects.toMatchObject({ status: 409 });
    await update({ caller: 'alice', grants: [editor], revocations: [{ subject_id: 'bob', resource_id: ARTIFACT_ID }] });

    expect(await artifactRoles()).toEqual([
      ['user', 'alice', 'artifact-manager'],
      ['user', 'bob', 'artifact-editor'],
    ]);
  });

  it('lets only one of two concurrent updates grant a subject a role on a resource', async () => {
    const results = await Promise.allSettled([
      update({ caller: 'owner', grants: [artifactGrant({ subject: user('bob'), role: 'artifact-viewer' })] }),
      update({ caller: 'owner', grants: [artifactGrant({ subject: user('bob'), role: 'artifact-editor' })] }),
    ]);

    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    expect(await artifactRoles()).toHaveLength(1);
  });

  it('revokes every role of a subject, matching the tenant ID to the tenant-wide grant', async () => {
    await update({ caller: 'owner', grants: [artifactGrant({ subject: user('alice'), role: 'artifact-viewer' })] });

    await update({
      caller: 'owner',
      revocations: [
        { subject_id: 'alice', resource_id: ARTIFACT_ID },
        { subject_id: TENANT, resource_id: SESSION_ID },
      ],
    });

    expect(await artifactRoles()).toEqual([]);
    expect(await sessionSubjectIds()).toEqual(['alice']);
  });

  it('requires manage access to every resource', async () => {
    await update({ caller: 'owner', grants: [artifactGrant({ subject: user('alice'), role: 'artifact-editor' })] });
    const viewer = artifactGrant({ subject: user('bob'), role: 'artifact-viewer' });

    await expect(update({ caller: 'alice', grants: [viewer] })).rejects.toMatchObject({ status: 403 });
    await expect(
      update({ caller: 'alice', revocations: [{ subject_id: 'alice', resource_id: SESSION_ID }] }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      update({ caller: 'carol', revocations: [{ subject_id: 'alice', resource_id: ARTIFACT_ID }] }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      update({ caller: 'owner', revocations: [{ subject_id: 'alice', resource_id: 'missing' }] }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      update({
        caller: 'owner',
        grants: [{ ...viewer, resource: { resource_type: 'artifact', resource_id: 'missing' } }],
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await artifactRoles()).toEqual([['user', 'alice', 'artifact-editor']]);
  });

  it('checks manage access before looking up granted users', async () => {
    await update({ caller: 'owner', grants: [artifactGrant({ subject: user('alice'), role: 'artifact-editor' })] });
    const unknown = artifactGrant({ subject: user('nobody'), role: 'artifact-viewer' });

    await expect(update({ caller: 'alice', grants: [unknown] })).rejects.toMatchObject({ status: 403 });
    await expect(update({ caller: 'carol', grants: [unknown] })).rejects.toMatchObject({ status: 404 });
  });

  it('rejects invalid grants', async () => {
    const invalid: RoleGrant[] = [
      artifactGrant({ subject: user('alice'), role: 'session-viewer' }),
      {
        subject: { subject_type: 'team', subject_id: 'eng' },
        role: 'session-viewer',
        resource: { resource_type: 'session', resource_id: SESSION_ID },
      },
      {
        subject: { subject_type: 'virtual_account', subject_id: 'bot' },
        role: 'session-viewer',
        resource: { resource_type: 'session', resource_id: SESSION_ID },
      },
      artifactGrant({ subject: { subject_type: 'tenant', subject_id: 'other-tenant' }, role: 'artifact-viewer' }),
      artifactGrant({ subject: user('nobody'), role: 'artifact-viewer' }),
    ];
    for (const grant of invalid) {
      await expect(update({ caller: 'owner', grants: [grant] })).rejects.toMatchObject({ status: 422 });
    }
    const sessionRole = artifactGrant({ subject: user('alice'), role: 'session-viewer' });
    await expect(update({ caller: 'owner', grants: [sessionRole] })).rejects.toMatchObject({
      message: 'Role session-viewer cannot be granted on resource type artifact.',
    });
    const twoRoles = [
      artifactGrant({ subject: user('alice'), role: 'artifact-viewer' }),
      artifactGrant({ subject: user('alice'), role: 'artifact-editor' }),
    ];
    await expect(update({ caller: 'owner', grants: twoRoles })).rejects.toMatchObject({ status: 422 });
    expect(await artifactRoles()).toEqual([]);
  });

  it('rejects granting an artifact role to its creator, looking up creators in one batch', async () => {
    const getCreatorIds = jest.spyOn(deps.artifactStore, 'getCreatorIds');

    await expect(
      update({
        caller: 'owner',
        grants: [
          artifactGrant({ subject: user('alice'), role: 'artifact-viewer' }),
          artifactGrant({ subject: user('owner'), role: 'artifact-viewer' }),
        ],
      }),
    ).rejects.toMatchObject({ status: 422, message: 'The artifact creator already has access.' });
    expect(getCreatorIds).toHaveBeenCalledTimes(1);
    expect(await artifactRoles()).toEqual([]);
  });

  it('rejects granting a session role to its creator', async () => {
    const sessionGrant = (subject_id: string): RoleGrant => ({
      subject: user(subject_id),
      role: 'session-viewer',
      resource: { resource_type: 'session', resource_id: SESSION_ID },
    });

    await expect(
      update({ caller: 'owner', grants: [sessionGrant('bob'), sessionGrant('owner')] }),
    ).rejects.toMatchObject({ status: 422, message: 'The session creator already has access.' });
    expect(await sessionSubjectIds()).toEqual(['alice', TENANT]);
  });
});
