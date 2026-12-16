import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import type { RequestContext } from '../../../src/auth/identity';
import type { IAgentStore } from '../../../src/db/agentStore';
import type { IScheduleStore } from '../../../src/db/scheduleStore';
import { EmptyTeamStore } from '../../../src/db/teamStore';

const ALICE: RequestContext = {
  tenant_id: 'default',
  subject: { id: 'alice', type: 'user', display_name: 'alice' },
  roles: [],
  user_credential: null,
};
const BOB: RequestContext = {
  tenant_id: 'default',
  subject: { id: 'bob', type: 'user', display_name: 'bob' },
  roles: [],
  user_credential: null,
};

const NO_TEAMS = new EmptyTeamStore();

describe('TrueForgeAuthorizer.getPermissions', () => {
  const authorizer = new TrueForgeAuthorizer();

  it('grants USE to everyone on agents and MANAGE/DELETE only to the owner', async () => {
    const agentStore = {
      getOwnedIds: jest.fn(async ({ subject_id }: { subject_id: string }) =>
        subject_id === 'alice' ? ['agent-1'] : [],
      ),
    } as unknown as IAgentStore;

    expect(
      await authorizer.getPermissions({
        resourceType: 'agent',
        requestContext: ALICE,
        resourceIds: ['agent-1', 'agent-2'],
        store: agentStore,
      }),
    ).toEqual({
      type: 'agent',
      permissions: {
        'agent-1': ['USE', 'MANAGE', 'DELETE'],
        'agent-2': ['USE'],
      },
    });

    expect(
      await authorizer.getPermissions({
        resourceType: 'agent',
        requestContext: BOB,
        resourceIds: ['agent-1'],
        store: agentStore,
      }),
    ).toEqual({
      type: 'agent',
      permissions: {
        'agent-1': ['USE'],
      },
    });
  });

  it('grants MANAGE/DELETE via canEditSchedule (owner or admin)', async () => {
    const scheduleStore = {
      getSchedulesByIds: jest.fn(async ({ ids }: { ids: readonly string[] }) =>
        ids.flatMap(id => {
          if (id === 'sched-1') {
            return [{ id: 'sched-1', created_by_subject: { subject_id: 'alice' } }];
          }
          if (id === 'sched-2') {
            return [{ id: 'sched-2', created_by_subject: { subject_id: 'carol' } }];
          }
          return [];
        }),
      ),
    } as unknown as IScheduleStore;

    expect(
      await authorizer.getPermissions({
        resourceType: 'schedule',
        requestContext: ALICE,
        resourceIds: ['sched-1', 'sched-2'],
        store: scheduleStore,
      }),
    ).toEqual({
      type: 'schedule',
      permissions: {
        'sched-1': ['MANAGE', 'DELETE'],
        'sched-2': [],
      },
    });

    expect(
      await authorizer.getPermissions({
        resourceType: 'schedule',
        requestContext: BOB,
        resourceIds: ['sched-1'],
        store: scheduleStore,
      }),
    ).toEqual({
      type: 'schedule',
      permissions: {
        'sched-1': [],
      },
    });

    const admin: RequestContext = { ...BOB, roles: ['admin'] };
    expect(
      await authorizer.getPermissions({
        resourceType: 'schedule',
        requestContext: admin,
        resourceIds: ['sched-1', 'sched-2'],
        store: scheduleStore,
      }),
    ).toEqual({
      type: 'schedule',
      permissions: {
        'sched-1': ['MANAGE', 'DELETE'],
        'sched-2': ['MANAGE', 'DELETE'],
      },
    });
  });

  it('batches schedule ownership with deduped ids (no per-id getSchedule)', async () => {
    const scheduleStore = {
      getSchedule: jest.fn(),
      getSchedulesByIds: jest.fn(async ({ ids }: { ids: readonly string[] }) => {
        expect(ids).toEqual(['sched-1']);
        return [{ id: 'sched-1', created_by_subject: { subject_id: 'alice' } }];
      }),
    } as unknown as IScheduleStore;

    await expect(
      authorizer.getPermissions({
        resourceType: 'schedule',
        requestContext: ALICE,
        resourceIds: Array.from({ length: 100 }, () => 'sched-1'),
        store: scheduleStore,
      }),
    ).resolves.toEqual({
      type: 'schedule',
      permissions: { 'sched-1': ['MANAGE', 'DELETE'] },
    });
    expect(scheduleStore.getSchedulesByIds).toHaveBeenCalledTimes(1);
    expect(scheduleStore.getSchedule).not.toHaveBeenCalled();
  });

  it('always grants tenant agent CREATE in standalone mode; sandbox env CREATE follows canManageOrDeleteEnvironment', async () => {
    expect(
      await authorizer.getPermissions({
        resourceType: 'tenant',
        requestContext: ALICE,
        resourceIds: [],
      }),
    ).toEqual({
      type: 'tenant',
      permissions: { agent: ['CREATE'], sandbox_environment: [] },
    });

    const admin: RequestContext = { ...ALICE, roles: ['admin'] };
    expect(
      await authorizer.getPermissions({
        resourceType: 'tenant',
        requestContext: admin,
        resourceIds: [],
      }),
    ).toEqual({
      type: 'tenant',
      permissions: { agent: ['CREATE'], sandbox_environment: ['CREATE'] },
    });
  });

  it('grants MANAGE/DELETE via canManageOrDeleteEnvironment (admin only)', async () => {
    const sandboxEnvironmentStore = {
      getEnvironmentsByIds: jest.fn(async () => [
        { id: 'env-1', name: 'alice-env', created_by_subject: { subject_id: 'alice' } },
        { id: 'env-2', name: 'carol-env', created_by_subject: { subject_id: 'carol' } },
      ]),
    };

    expect(
      await authorizer.getPermissions({
        resourceType: 'sandbox_environment',
        requestContext: ALICE,
        resourceIds: ['env-1', 'env-2'],
        store: sandboxEnvironmentStore as never,
      }),
    ).toEqual({
      type: 'sandbox_environment',
      permissions: {
        'env-1': [],
        'env-2': [],
      },
    });

    const admin: RequestContext = { ...BOB, roles: ['admin'] };
    expect(
      await authorizer.getPermissions({
        resourceType: 'sandbox_environment',
        requestContext: admin,
        resourceIds: ['env-1', 'env-2'],
        store: sandboxEnvironmentStore as never,
      }),
    ).toEqual({
      type: 'sandbox_environment',
      permissions: {
        'env-1': ['MANAGE', 'DELETE'],
        'env-2': ['MANAGE', 'DELETE'],
      },
    });
  });

  it('merges creator READ/MANAGE/DELETE with READ from own or tenant-wide session grants', async () => {
    const store = { getOwnedIds: jest.fn(async () => ['s-own', 's-own-shared']) };
    const accessControlStore = {
      listSubjectRoleGrants: jest.fn(async () => [
        {
          resource_id: 's-own-shared',
          subject_type: 'tenant' as const,
          subject_id: 'default',
          role: 'session-viewer',
          created_at: '',
        },
        {
          resource_id: 's-user',
          subject_type: 'user' as const,
          subject_id: 'alice',
          role: 'session-viewer',
          created_at: '',
        },
        {
          resource_id: 's-tenant',
          subject_type: 'tenant' as const,
          subject_id: 'default',
          role: 'session-viewer',
          created_at: '',
        },
      ]),
    };

    expect(
      await authorizer.getPermissions({
        resourceType: 'session',
        requestContext: ALICE,
        resourceIds: ['s-own', 's-own-shared', 's-user', 's-tenant', 's-none'],
        store,
        accessControlStore,
      }),
    ).toEqual({
      type: 'session',
      permissions: {
        's-own': ['READ', 'MANAGE', 'DELETE'],
        's-own-shared': ['READ', 'MANAGE', 'DELETE'],
        's-user': ['READ'],
        's-tenant': ['READ'],
        's-none': [],
      },
    });
    expect(accessControlStore.listSubjectRoleGrants).toHaveBeenCalledWith({
      tenant_id: 'default',
      resource_type: 'session',
      resource_ids: ['s-own', 's-own-shared', 's-user', 's-tenant', 's-none'],
      subjects: [
        { subject_type: 'tenant', subject_id: 'default' },
        { subject_type: 'user', subject_id: 'alice' },
      ],
    });
  });

  it('merges artifact role actions from own and tenant-wide grants and ignores unknown roles', async () => {
    const store = { getOwnedIds: jest.fn(async () => ['a-own']) };
    const grant = (resource_id: string, role: string) => ({
      resource_id,
      subject_type: 'user' as const,
      subject_id: 'alice',
      role,
      created_at: '',
    });
    const accessControlStore = {
      listSubjectRoleGrants: jest.fn(async () => [
        grant('a-shared', 'artifact-viewer'),
        grant('a-shared', 'artifact-editor'),
        grant('a-managed', 'artifact-manager'),
        grant('a-unknown', 'admin'),
        {
          resource_id: 'a-tenant',
          subject_type: 'tenant' as const,
          subject_id: 'default',
          role: 'artifact-editor',
          created_at: '',
        },
      ]),
    };

    expect(
      await authorizer.getPermissions({
        resourceType: 'artifact',
        requestContext: ALICE,
        resourceIds: ['a-own', 'a-shared', 'a-managed', 'a-unknown', 'a-tenant'],
        store,
        accessControlStore,
        teamStore: NO_TEAMS,
      }),
    ).toEqual({
      type: 'artifact',
      permissions: {
        'a-own': ['READ', 'WRITE', 'MANAGE'],
        'a-shared': ['READ', 'WRITE'],
        'a-managed': ['READ', 'WRITE', 'MANAGE'],
        'a-unknown': [],
        'a-tenant': ['READ', 'WRITE'],
      },
    });
  });

  it('matches virtual-account grants for virtual-account callers on artifacts but not on sessions', async () => {
    const bot: RequestContext = { ...ALICE, subject: { id: 'bot', type: 'serviceaccount', display_name: 'bot' } };
    const store = { getOwnedIds: jest.fn(async () => []) };
    const accessControlStore = {
      listSubjectRoleGrants: jest.fn(async () => [
        {
          resource_id: 'a-1',
          subject_type: 'virtual_account' as const,
          subject_id: 'bot',
          role: 'artifact-viewer',
          created_at: '',
        },
      ]),
    };
    const teamStore = { getCallerTeamIds: jest.fn(async () => ['eng']) };
    const tenantWide = { subject_type: 'tenant', subject_id: 'default' };

    expect(
      await authorizer.getPermissions({
        resourceType: 'artifact',
        requestContext: bot,
        resourceIds: ['a-1'],
        store,
        accessControlStore,
        teamStore,
      }),
    ).toEqual({ type: 'artifact', permissions: { 'a-1': ['READ'] } });
    await authorizer.getPermissions({
      resourceType: 'session',
      requestContext: bot,
      resourceIds: ['s-1'],
      store,
      accessControlStore,
    });

    expect(accessControlStore.listSubjectRoleGrants).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        resource_type: 'artifact',
        subjects: [tenantWide, { subject_type: 'virtual_account', subject_id: 'bot' }],
      }),
    );
    expect(accessControlStore.listSubjectRoleGrants).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ resource_type: 'session', subjects: [tenantWide] }),
    );
    expect(teamStore.getCallerTeamIds).not.toHaveBeenCalled();
  });

  it("matches grants to the caller's teams on artifacts only", async () => {
    const store = { getOwnedIds: jest.fn(async () => []) };
    const accessControlStore = { listSubjectRoleGrants: jest.fn(async () => []) };
    const teamStore = { getCallerTeamIds: jest.fn(async () => ['eng', 'ops']) };

    await authorizer.getPermissions({
      resourceType: 'artifact',
      requestContext: ALICE,
      resourceIds: ['a-1'],
      store,
      accessControlStore,
      teamStore,
    });
    await authorizer.getPermissions({
      resourceType: 'session',
      requestContext: ALICE,
      resourceIds: ['s-1'],
      store,
      accessControlStore,
    });

    expect(teamStore.getCallerTeamIds).toHaveBeenCalledTimes(1);
    expect(teamStore.getCallerTeamIds).toHaveBeenCalledWith({ context: ALICE });
    expect(accessControlStore.listSubjectRoleGrants).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        subjects: [
          { subject_type: 'tenant', subject_id: 'default' },
          { subject_type: 'user', subject_id: 'alice' },
          { subject_type: 'team', subject_id: 'eng' },
          { subject_type: 'team', subject_id: 'ops' },
        ],
      }),
    );
    expect(accessControlStore.listSubjectRoleGrants).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        subjects: [
          { subject_type: 'tenant', subject_id: 'default' },
          { subject_type: 'user', subject_id: 'alice' },
        ],
      }),
    );
  });

  // Reserved: patch (MANAGE) yes, delete no — enable / set-default stay available to admins.
  it('grants MANAGE but not DELETE on the platform-provisioned environment for admins', async () => {
    const sandboxEnvironmentStore = {
      getEnvironmentsByIds: jest.fn(async () => [
        { id: 'env-managed', name: 'trueforge-sandbox-env', created_by_subject: { subject_id: 'alice' } },
      ]),
    };

    const admin: RequestContext = { ...BOB, roles: ['admin'] };
    expect(
      await authorizer.getPermissions({
        resourceType: 'sandbox_environment',
        requestContext: admin,
        resourceIds: ['env-managed'],
        store: sandboxEnvironmentStore as never,
      }),
    ).toEqual({
      type: 'sandbox_environment',
      permissions: { 'env-managed': ['MANAGE'] },
    });
  });
});
