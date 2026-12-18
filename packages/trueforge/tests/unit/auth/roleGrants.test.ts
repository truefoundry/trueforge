import type { Kysely, Transaction } from 'kysely';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import type { RequestContext } from '../../../src/auth/identity';
import {
  listRoleAssignments,
  updateRoleGrants,
  type RoleGrant,
  type RoleGrantDeps,
} from '../../../src/auth/roleGrants';
import type { RoleGrantSubject } from '../../../src/db/accessControlStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import type { IResourceOwnershipStore } from '../../../src/db/resourceOwnershipStore';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteArtifactStore } from '../../../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import type { Database } from '../../../src/db/sqlite/types';
import { EmptyTeamStore, type ITeamStore } from '../../../src/db/teamStore';
import type { IUserStore } from '../../../src/db/userStore';
import { EmptyVirtualAccountStore, type IVirtualAccountStore } from '../../../src/db/virtualAccountStore';
import type {
  UpdateRoleAssignmentsRequestGrant,
  UpdateRoleAssignmentsRequestRevocation,
} from '../../../src/schemas/roleAssignment';
import type { Role, RoleResourceType } from '../../../src/schemas/roles';

const TENANT = 'default';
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

const teamStore: ITeamStore = {
  getCallerTeamIds: () => Promise.resolve([]),
  getTeamsByIds: ({ ids }) => Promise.resolve(ids.includes('eng') ? [{ id: 'eng', display_name: 'Engineering' }] : []),
};

const virtualAccountStore: IVirtualAccountStore = {
  getVirtualAccountsByIds: ({ ids }) =>
    Promise.resolve(ids.includes('bot') ? [{ id: 'bot', display_name: 'Build Bot' }] : []),
};

function contextFor(caller: string): RequestContext {
  return {
    tenant_id: TENANT,
    subject: { id: caller, type: 'user', display_name: caller },
    roles: [],
    user_credential: null,
  };
}

function artifactGrant(input: { subject: RoleGrantSubject; role: Role }): UpdateRoleAssignmentsRequestGrant {
  return { ...input, resource: { resource_type: 'artifact', resource_id: ARTIFACT_ID } };
}

function user(subject_id: string): RoleGrantSubject {
  return { subject_type: 'user', subject_id };
}

describe('updateRoleGrants', () => {
  let db: Kysely<Database>;
  let deps: RoleGrantDeps<Transaction<Database>>;
  let accessControlStore: SqliteAccessControlStore;
  let artifactStore: SqliteArtifactStore;

  function update(input: {
    caller: string;
    grants?: RoleGrant[];
    revocations?: UpdateRoleAssignmentsRequestRevocation[];
  }): Promise<void> {
    return updateRoleGrants({
      deps,
      context: contextFor(input.caller),
      grants: input.grants ?? [],
      revocations: input.revocations ?? [],
    });
  }

  async function roles(input: { resource_type: RoleResourceType; resource_id: string }): Promise<string[][]> {
    const { data } = await accessControlStore.listResourceRoleGrants({
      tenant_id: TENANT,
      ...input,
      limit: 50,
      page_token: undefined,
    });
    return data.map(grant => [grant.subject_type, grant.subject_id, grant.role]).sort();
  }

  function artifactRoles(): Promise<string[][]> {
    return roles({ resource_type: 'artifact', resource_id: ARTIFACT_ID });
  }

  beforeEach(async () => {
    db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    artifactStore = new SqliteArtifactStore(db);
    accessControlStore = new SqliteAccessControlStore(db);
    deps = {
      authorizer: new TrueForgeAuthorizer(),
      accessControlStore,
      resourceStores: { artifact: artifactStore },
      teamStore,
      virtualAccountStore,
      userStore,
      withTransaction: callback => db.transaction().execute(callback),
    };
    await artifactStore.createVersion({
      tenant_id: TENANT,
      artifact_id: ARTIFACT_ID,
      name: 'Report',
      files_metadata: { entry_point: 'index.html', total_bytes: 1, root_path: `uploads/${ARTIFACT_ID}` },
      created_by_subject: OWNER,
      created_by_session_id: 'creator-session',
      created_by_agent_id: null,
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await db.destroy();
  });

  it('grants roles on an artifact, including the tenant-wide `user` / `*` subject', async () => {
    const getUsersByIds = jest.spyOn(userStore, 'getUsersByIds');
    await update({
      caller: 'owner',
      grants: [
        artifactGrant({ subject: user('alice'), role: 'artifact-editor' }),
        artifactGrant({ subject: { subject_type: 'team', subject_id: 'eng' }, role: 'artifact-viewer' }),
        artifactGrant({ subject: { subject_type: 'virtual_account', subject_id: 'bot' }, role: 'artifact-editor' }),
        artifactGrant({ subject: user('*'), role: 'artifact-viewer' }),
      ],
    });

    expect(await artifactRoles()).toEqual([
      ['team', 'eng', 'artifact-viewer'],
      ['user', '*', 'artifact-viewer'],
      ['user', 'alice', 'artifact-editor'],
      ['virtual_account', 'bot', 'artifact-editor'],
    ]);
    // `*` is everyone, so it is never looked up as a user.
    expect(getUsersByIds).toHaveBeenCalledWith(expect.objectContaining({ ids: ['alice'] }));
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

  it('locks the revoked resources before a revoke-only update deletes', async () => {
    const lock = jest.spyOn(accessControlStore, 'listSubjectRoleGrantsForUpdate');
    const deleteRoleGrants = jest.spyOn(accessControlStore, 'deleteRoleGrants');

    await update({ caller: 'owner', revocations: [{ subject_id: 'bob', resource_id: ARTIFACT_ID }] });

    expect(lock).toHaveBeenCalledWith(
      { tenant_id: TENANT, resource_type: 'artifact', resource_ids: [ARTIFACT_ID], subjects: [] },
      expect.anything(),
    );
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(deleteRoleGrants.mock.invocationCallOrder[0] ?? 0);
  });

  it('applies a revoke racing an uncommitted grant after the grant commits', async () => {
    const { promise: granted, resolve: markGranted } = Promise.withResolvers<null>();
    const { promise: released, resolve: release } = Promise.withResolvers<null>();
    const createRoleGrants = accessControlStore.createRoleGrants.bind(accessControlStore);
    jest.spyOn(accessControlStore, 'createRoleGrants').mockImplementationOnce(async (input, transaction) => {
      await createRoleGrants(input, transaction);
      markGranted(null);
      await released;
    });

    const grant = update({
      caller: 'owner',
      grants: [artifactGrant({ subject: user('bob'), role: 'artifact-viewer' })],
    });
    await granted;
    let revoked = false;
    const revoke = update({ caller: 'owner', revocations: [{ subject_id: 'bob', resource_id: ARTIFACT_ID }] }).then(
      () => {
        revoked = true;
      },
    );
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(revoked).toBe(false);

    release(null);
    await Promise.all([grant, revoke]);
    expect(await artifactRoles()).toEqual([]);
  });

  it('revokes every role of a subject, including the tenant-wide grant', async () => {
    await update({
      caller: 'owner',
      grants: [
        artifactGrant({ subject: user('alice'), role: 'artifact-viewer' }),
        artifactGrant({ subject: user('*'), role: 'artifact-viewer' }),
      ],
    });

    await update({
      caller: 'owner',
      revocations: [
        { subject_id: 'alice', resource_id: ARTIFACT_ID },
        { subject_id: '*', resource_id: ARTIFACT_ID },
      ],
    });

    expect(await artifactRoles()).toEqual([]);
  });

  it('requires manage access to every resource', async () => {
    await update({ caller: 'owner', grants: [artifactGrant({ subject: user('alice'), role: 'artifact-editor' })] });
    const viewer = artifactGrant({ subject: user('bob'), role: 'artifact-viewer' });

    await expect(update({ caller: 'alice', grants: [viewer] })).rejects.toMatchObject({ status: 403 });
    await expect(
      update({ caller: 'alice', revocations: [{ subject_id: 'owner', resource_id: ARTIFACT_ID }] }),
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

  it('rechecks manage access under the lock so a manager revoked mid-update cannot restore their grant', async () => {
    await update({ caller: 'owner', grants: [artifactGrant({ subject: user('alice'), role: 'artifact-manager' })] });
    jest.spyOn(userStore, 'getUsersByIds').mockImplementationOnce(async ({ ids }) => {
      await update({ caller: 'owner', revocations: [{ subject_id: 'alice', resource_id: ARTIFACT_ID }] });
      return USERS.filter(({ id }) => ids.includes(id));
    });

    await expect(
      update({ caller: 'alice', grants: [artifactGrant({ subject: user('alice'), role: 'artifact-manager' })] }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await artifactRoles()).toEqual([]);
  });

  it('checks manage access before looking up granted users', async () => {
    await update({ caller: 'owner', grants: [artifactGrant({ subject: user('alice'), role: 'artifact-editor' })] });
    const unknown = artifactGrant({ subject: user('nobody'), role: 'artifact-viewer' });

    await expect(update({ caller: 'alice', grants: [unknown] })).rejects.toMatchObject({ status: 403 });
    await expect(update({ caller: 'carol', grants: [unknown] })).rejects.toMatchObject({ status: 404 });
  });

  it('rejects invalid grants', async () => {
    const invalid: UpdateRoleAssignmentsRequestGrant[] = [
      artifactGrant({ subject: user('alice'), role: 'session-viewer' }),
      artifactGrant({ subject: { subject_type: 'team', subject_id: '*' }, role: 'artifact-viewer' }),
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

  it('rejects unknown teams and virtual accounts, looking each type up once', async () => {
    const getTeamsByIds = jest.spyOn(teamStore, 'getTeamsByIds');
    const getVirtualAccountsByIds = jest.spyOn(virtualAccountStore, 'getVirtualAccountsByIds');
    const team = (subject_id: string): RoleGrantSubject => ({ subject_type: 'team', subject_id });
    const virtualAccount = (subject_id: string): RoleGrantSubject => ({ subject_type: 'virtual_account', subject_id });

    await expect(
      update({
        caller: 'owner',
        grants: [
          artifactGrant({ subject: team('eng'), role: 'artifact-viewer' }),
          artifactGrant({ subject: team('ghost'), role: 'artifact-viewer' }),
        ],
      }),
    ).rejects.toMatchObject({ status: 422, message: 'Unknown teams: ghost' });
    expect(getTeamsByIds).toHaveBeenCalledTimes(1);
    expect(getVirtualAccountsByIds).not.toHaveBeenCalled();

    await expect(
      update({
        caller: 'owner',
        grants: [artifactGrant({ subject: virtualAccount('old-bot'), role: 'artifact-viewer' })],
      }),
    ).rejects.toMatchObject({ status: 422, message: 'Unknown virtual accounts: old-bot' });
    expect(getVirtualAccountsByIds).toHaveBeenCalledTimes(1);
    expect(await artifactRoles()).toEqual([]);
  });

  it('rejects team and virtual account grants without a team or virtual account source', async () => {
    deps = { ...deps, teamStore: new EmptyTeamStore(), virtualAccountStore: new EmptyVirtualAccountStore() };

    await expect(
      update({
        caller: 'owner',
        grants: [artifactGrant({ subject: { subject_type: 'team', subject_id: 'eng' }, role: 'artifact-viewer' })],
      }),
    ).rejects.toMatchObject({ status: 422, message: 'Unknown teams: eng' });
    await expect(
      update({
        caller: 'owner',
        grants: [
          artifactGrant({ subject: { subject_type: 'virtual_account', subject_id: 'bot' }, role: 'artifact-viewer' }),
        ],
      }),
    ).rejects.toMatchObject({ status: 422, message: 'Unknown virtual accounts: bot' });
  });

  it('rejects granting an artifact role to its creator, looking up creators in one batch', async () => {
    const getCreatorIds = jest.spyOn(artifactStore, 'getCreatorIds');

    await expect(
      update({
        caller: 'owner',
        grants: [
          artifactGrant({ subject: user('alice'), role: 'artifact-viewer' }),
          artifactGrant({ subject: user('owner'), role: 'artifact-viewer' }),
        ],
      }),
    ).rejects.toMatchObject({ status: 422, message: 'The resource creator already has access.' });
    expect(getCreatorIds).toHaveBeenCalledTimes(1);
    expect(await artifactRoles()).toEqual([]);
  });

  it('lists blank display names as the subject id', async () => {
    await update({
      caller: 'owner',
      grants: [
        artifactGrant({ subject: user('alice'), role: 'artifact-viewer' }),
        artifactGrant({ subject: { subject_type: 'team', subject_id: 'eng' }, role: 'artifact-viewer' }),
      ],
    });
    deps = {
      ...deps,
      userStore: {
        ...userStore,
        getUsersByIds: ({ ids }) =>
          Promise.resolve(ids.map(id => ({ id, display_name: '', email: `${id}@example.com` }))),
      },
      teamStore: {
        ...teamStore,
        getTeamsByIds: ({ ids }) => Promise.resolve(ids.map(id => ({ id, display_name: ' ' }))),
      },
    };

    const { data } = await listRoleAssignments({
      deps,
      context: contextFor('owner'),
      resource_type: 'artifact',
      resource_id: ARTIFACT_ID,
      limit: 50,
      page_token: undefined,
    });

    expect(data.map(({ subject }) => [subject.subject_id, subject.subject_display_name]).sort()).toEqual([
      ['alice', 'alice'],
      ['eng', 'eng'],
    ]);
  });

  describe('with a second resource type', () => {
    const SESSION_ID = 'shared-session';
    let sessionCreators: Map<string, string>;
    const sessionStore: IResourceOwnershipStore = {
      getOwnedIds: ({ ids, subject_id }) => Promise.resolve(ids.filter(id => sessionCreators.get(id) === subject_id)),
      getCreatorIds: ({ resource_ids }) =>
        Promise.resolve(
          new Map(
            resource_ids.flatMap((id): [string, string][] => {
              const creator = sessionCreators.get(id);
              return creator === undefined ? [] : [[id, creator]];
            }),
          ),
        ),
    };

    function sessionGrant(input: { subject: RoleGrantSubject; resource_id?: string }): RoleGrant {
      return {
        subject: input.subject,
        role: 'session-viewer',
        resource: { resource_type: 'session', resource_id: input.resource_id ?? SESSION_ID },
      };
    }

    function sessionRoles(): Promise<string[][]> {
      return roles({ resource_type: 'session', resource_id: SESSION_ID });
    }

    beforeEach(() => {
      sessionCreators = new Map([[SESSION_ID, 'owner']]);
      deps = { ...deps, resourceStores: { artifact: artifactStore, session: sessionStore } };
    });

    it('grants roles on several resource types in one update, checking each type in one batch', async () => {
      const getPermissions = jest.spyOn(deps.authorizer, 'getPermissions');
      const getArtifactCreatorIds = jest.spyOn(artifactStore, 'getCreatorIds');
      const getSessionCreatorIds = jest.spyOn(sessionStore, 'getCreatorIds');

      await update({
        caller: 'owner',
        grants: [
          artifactGrant({ subject: user('alice'), role: 'artifact-viewer' }),
          artifactGrant({ subject: user('bob'), role: 'artifact-editor' }),
          sessionGrant({ subject: user('alice') }),
          sessionGrant({ subject: user('*') }),
        ],
      });

      expect(await artifactRoles()).toEqual([
        ['user', 'alice', 'artifact-viewer'],
        ['user', 'bob', 'artifact-editor'],
      ]);
      expect(await sessionRoles()).toEqual([
        ['user', '*', 'session-viewer'],
        ['user', 'alice', 'session-viewer'],
      ]);
      expect(getArtifactCreatorIds).toHaveBeenCalledTimes(1);
      expect(getSessionCreatorIds).toHaveBeenCalledTimes(1);
      // Once before the lock and once under it, per type.
      expect(getPermissions.mock.calls.map(([call]) => call.resourceType).sort()).toEqual([
        'artifact',
        'artifact',
        'session',
        'session',
      ]);
    });

    it('requires manage access on every resource type, writing nothing otherwise', async () => {
      await update({
        caller: 'owner',
        grants: [
          artifactGrant({ subject: user('alice'), role: 'artifact-manager' }),
          sessionGrant({ subject: user('alice') }),
        ],
      });
      sessionCreators.set('hidden-session', 'carol');

      await expect(
        update({
          caller: 'alice',
          grants: [
            artifactGrant({ subject: user('bob'), role: 'artifact-viewer' }),
            sessionGrant({ subject: user('bob') }),
          ],
        }),
      ).rejects.toMatchObject({ status: 403, message: `You cannot manage access to ${SESSION_ID}.` });
      await expect(
        update({
          caller: 'alice',
          grants: [
            artifactGrant({ subject: user('bob'), role: 'artifact-viewer' }),
            sessionGrant({ subject: user('bob'), resource_id: 'hidden-session' }),
          ],
        }),
      ).rejects.toMatchObject({ status: 404, message: 'Resource not found: hidden-session' });
      expect(await artifactRoles()).toEqual([['user', 'alice', 'artifact-manager']]);
      expect(await sessionRoles()).toEqual([['user', 'alice', 'session-viewer']]);
    });

    it('rejects subject types and resource types the configuration does not allow', async () => {
      await expect(
        update({ caller: 'owner', grants: [sessionGrant({ subject: { subject_type: 'team', subject_id: 'eng' } })] }),
      ).rejects.toMatchObject({ status: 422, message: 'A team cannot be granted a role on resource type session.' });

      deps = { ...deps, resourceStores: { artifact: artifactStore } };
      await expect(
        update({ caller: 'owner', grants: [sessionGrant({ subject: user('alice') })] }),
      ).rejects.toMatchObject({ status: 422, message: 'Role assignments are not supported on resource type session.' });
      expect(await sessionRoles()).toEqual([]);
    });

    it('resolves revoked resources across stores, requiring manage access on each', async () => {
      await update({
        caller: 'owner',
        grants: [
          artifactGrant({ subject: user('alice'), role: 'artifact-manager' }),
          sessionGrant({ subject: user('alice') }),
          sessionGrant({ subject: user('bob') }),
        ],
      });
      const lock = jest.spyOn(accessControlStore, 'listSubjectRoleGrantsForUpdate');

      await expect(
        update({ caller: 'alice', revocations: [{ subject_id: 'bob', resource_id: SESSION_ID }] }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        update({ caller: 'owner', revocations: [{ subject_id: 'alice', resource_id: 'missing' }] }),
      ).rejects.toMatchObject({ status: 404, message: 'Resource not found: missing' });

      lock.mockClear();
      await update({
        caller: 'owner',
        revocations: [
          { subject_id: 'alice', resource_id: ARTIFACT_ID },
          { subject_id: 'alice', resource_id: SESSION_ID },
          { subject_id: 'bob', resource_id: SESSION_ID },
        ],
      });

      expect(lock.mock.calls.slice(0, 2).map(([call]) => [call.resource_type, call.resource_ids])).toEqual([
        ['session', [SESSION_ID]],
        ['artifact', [ARTIFACT_ID]],
      ]);
      expect(await artifactRoles()).toEqual([]);
      expect(await sessionRoles()).toEqual([]);
    });

    it('requires manage access on every type holding a revoked id', async () => {
      sessionCreators.set(ARTIFACT_ID, 'carol');

      await expect(
        update({ caller: 'owner', revocations: [{ subject_id: 'alice', resource_id: ARTIFACT_ID }] }),
      ).rejects.toMatchObject({ status: 404 });

      sessionCreators.set(ARTIFACT_ID, 'owner');
      await update({ caller: 'owner', revocations: [{ subject_id: 'alice', resource_id: ARTIFACT_ID }] });
    });
  });
});
