import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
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
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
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
  let agentStore: SqliteAgentStore;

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
    agentStore = new SqliteAgentStore(db);
    accessControlStore = new SqliteAccessControlStore(db);
    deps = {
      authorizer: new TrueForgeAuthorizer(),
      accessControlStore,
      resourceStores: { artifact: artifactStore, agent: agentStore },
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

  async function createAgent(): Promise<string> {
    const agent = await agentStore.createAgent({
      tenant_id: TENANT,
      name: 'research',
      description: '',
      manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
      external_id: null,
      created_by_subject: OWNER,
    });
    return agent.id;
  }

  afterEach(async () => {
    jest.restoreAllMocks();
    await db.destroy();
  });

  it('grants roles on an artifact, storing a tenant subject as tenant-wide', async () => {
    await update({
      caller: 'owner',
      grants: [
        artifactGrant({ subject: user('alice'), role: 'artifact-editor' }),
        artifactGrant({ subject: { subject_type: 'team', subject_id: 'eng' }, role: 'artifact-viewer' }),
        artifactGrant({ subject: { subject_type: 'virtual_account', subject_id: 'bot' }, role: 'artifact-editor' }),
        artifactGrant({ subject: { subject_type: 'tenant', subject_id: TENANT }, role: 'artifact-viewer' }),
      ],
    });

    expect(await artifactRoles()).toEqual([
      ['team', 'eng', 'artifact-viewer'],
      ['tenant', TENANT, 'artifact-viewer'],
      ['user', 'alice', 'artifact-editor'],
      ['virtual_account', 'bot', 'artifact-editor'],
    ]);
  });

  it('lets a subject hold several roles on a resource, and a revoke removes all of them', async () => {
    await update({ caller: 'owner', grants: [artifactGrant({ subject: user('alice'), role: 'artifact-manager' })] });
    await update({
      caller: 'alice',
      grants: [
        artifactGrant({ subject: user('bob'), role: 'artifact-viewer' }),
        artifactGrant({ subject: user('bob'), role: 'artifact-editor' }),
      ],
    });
    expect(await artifactRoles()).toEqual([
      ['user', 'alice', 'artifact-manager'],
      ['user', 'bob', 'artifact-editor'],
      ['user', 'bob', 'artifact-viewer'],
    ]);

    await update({ caller: 'alice', revocations: [{ subject_id: 'bob', resource_id: ARTIFACT_ID }] });

    expect(await artifactRoles()).toEqual([['user', 'alice', 'artifact-manager']]);
  });

  it('grants a subject the roles of two concurrent updates', async () => {
    await Promise.all([
      update({ caller: 'owner', grants: [artifactGrant({ subject: user('bob'), role: 'artifact-viewer' })] }),
      update({ caller: 'owner', grants: [artifactGrant({ subject: user('bob'), role: 'artifact-editor' })] }),
    ]);

    expect(await artifactRoles()).toEqual([
      ['user', 'bob', 'artifact-editor'],
      ['user', 'bob', 'artifact-viewer'],
    ]);
  });

  it('grants several agent roles to one subject, lists them, and revokes them together', async () => {
    const agent_id = await createAgent();
    const grant = (role: Role): RoleGrant => ({
      subject: user('alice'),
      role,
      resource: { resource_type: 'agent', resource_id: agent_id },
    });

    await update({ caller: 'owner', grants: [grant('agent-access'), grant('agent-session-viewer')] });

    expect(await roles({ resource_type: 'agent', resource_id: agent_id })).toEqual([
      ['user', 'alice', 'agent-access'],
      ['user', 'alice', 'agent-session-viewer'],
    ]);
    const listed = await listRoleAssignments({
      deps,
      context: contextFor('bob'),
      resource_type: 'agent',
      resource_id: agent_id,
      limit: 50,
      page_token: undefined,
    });
    expect(listed.data.map(item => item.role).sort()).toEqual(['agent-access', 'agent-session-viewer']);

    await update({ caller: 'owner', revocations: [{ subject_id: 'alice', resource_id: agent_id }] });

    expect(await roles({ resource_type: 'agent', resource_id: agent_id })).toEqual([]);
  });

  it('lets only an agent manager change agent roles, and rejects a tenant subject or an artifact role', async () => {
    const agent_id = await createAgent();
    const resource = { resource_type: 'agent', resource_id: agent_id } as const;

    await expect(
      update({ caller: 'alice', grants: [{ subject: user('bob'), role: 'agent-access', resource }] }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      update({
        caller: 'owner',
        grants: [{ subject: { subject_type: 'tenant', subject_id: TENANT }, role: 'agent-access', resource }],
      }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      update({ caller: 'owner', grants: [{ subject: user('bob'), role: 'artifact-viewer', resource }] }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      update({ caller: 'owner', grants: [{ subject: user('owner'), role: 'agent-manager', resource }] }),
    ).rejects.toMatchObject({ message: 'The resource creator already has access.' });
  });

  it('answers 404 when granting or listing on a missing agent', async () => {
    const resource = { resource_type: 'agent', resource_id: 'missing-agent' } as const;

    await expect(
      update({ caller: 'owner', grants: [{ subject: user('alice'), role: 'agent-access', resource }] }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      listRoleAssignments({
        deps,
        context: contextFor('owner'),
        resource_type: 'agent',
        resource_id: 'missing-agent',
        limit: 50,
        page_token: undefined,
      }),
    ).rejects.toMatchObject({ status: 404 });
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

  it('revokes every role of a subject, matching the tenant ID to the tenant-wide grant', async () => {
    await update({
      caller: 'owner',
      grants: [
        artifactGrant({ subject: user('alice'), role: 'artifact-viewer' }),
        artifactGrant({ subject: { subject_type: 'tenant', subject_id: TENANT }, role: 'artifact-viewer' }),
      ],
    });

    await update({
      caller: 'owner',
      revocations: [
        { subject_id: 'alice', resource_id: ARTIFACT_ID },
        { subject_id: TENANT, resource_id: ARTIFACT_ID },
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
    const agentRole = artifactGrant({ subject: user('alice'), role: 'agent-manager' });
    await expect(update({ caller: 'owner', grants: [agentRole] })).rejects.toMatchObject({
      message: 'Role agent-manager cannot be granted on resource type artifact.',
    });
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
          sessionGrant({ subject: { subject_type: 'tenant', subject_id: TENANT } }),
        ],
      });

      expect(await artifactRoles()).toEqual([
        ['user', 'alice', 'artifact-viewer'],
        ['user', 'bob', 'artifact-editor'],
      ]);
      expect(await sessionRoles()).toEqual([
        ['tenant', TENANT, 'session-viewer'],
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
