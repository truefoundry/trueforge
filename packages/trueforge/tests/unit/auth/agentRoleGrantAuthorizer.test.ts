import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import type { Kysely } from 'kysely';
import { AgentRoleGrantAuthorizer } from '../../../src/auth/agentRoleGrantAuthorizer';
import type { Authorizer } from '../../../src/auth/authorizer';
import type { RequestContext } from '../../../src/auth/identity';
import type { AgentRecord } from '../../../src/db/agentStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteScheduleStore } from '../../../src/db/sqlite/schedule-store/SqliteScheduleStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import type { Database } from '../../../src/db/sqlite/types';
import type { ITeamStore } from '../../../src/db/teamStore';
import type { Role } from '../../../src/schemas/roles';

const TENANT = 'default';
const CREATOR = { subject_id: 'creator', subject_type: 'user', subject_display_name: 'Creator' } as const;

function contextFor(caller: string): RequestContext {
  return {
    tenant_id: TENANT,
    subject: { id: caller, type: 'user', display_name: caller },
    roles: [],
    user_credential: null,
  };
}

const teamStore: ITeamStore = {
  getCallerTeamIds: () => Promise.resolve(['eng']),
  getTeamsByIds: () => Promise.resolve([]),
};

/** Answers for non-agent resources only: an agent decision that reaches it fails the test. */
const inner: Authorizer = {
  listAgentsWithAccess: () => Promise.reject(new Error('inner must not decide agent access')),
  canAccessAgent: () => Promise.reject(new Error('inner must not decide agent access')),
  getPermissions: ({ resourceIds, resourceType }) => {
    if (resourceType === 'agent') {
      return Promise.reject(new Error('inner must not decide agent access'));
    }
    return Promise.resolve({
      type: resourceType,
      permissions: Object.fromEntries(
        resourceIds.map(id => [id, resourceType === 'schedule' ? ['MANAGE' as const] : []]),
      ),
    });
  },
};

describe('AgentRoleGrantAuthorizer', () => {
  let db: Kysely<Database>;
  let accessControlStore: SqliteAccessControlStore;
  let agentStore: SqliteAgentStore;
  let sessionStore: SqliteSessionStore;
  let authorizer: AgentRoleGrantAuthorizer;

  async function createAgent(name: string, external_id: string, creator = 'creator'): Promise<AgentRecord> {
    return agentStore.createAgent({
      tenant_id: TENANT,
      name,
      description: '',
      manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
      external_id,
      created_by_subject: { ...CREATOR, subject_id: creator },
    });
  }

  async function grant(input: {
    agent: AgentRecord;
    role: Role;
    subject: { subject_type: 'user' | 'team'; subject_id: string };
  }): Promise<void> {
    await accessControlStore.createRoleGrants({
      tenant_id: TENANT,
      grants: [{ resource_type: 'agent', resource_id: input.agent.id, subject: input.subject, role: input.role }],
    });
  }

  beforeEach(async () => {
    db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    accessControlStore = new SqliteAccessControlStore(db);
    agentStore = new SqliteAgentStore(db);
    sessionStore = new SqliteSessionStore(db);
    authorizer = new AgentRoleGrantAuthorizer({ inner, accessControlStore, teamStore, sessionStore });
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('allows the creator and the actions a role granted to the user or their team, and nothing else', async () => {
    const created = await createAgent('created', 'ag_0', 'alice');
    const used = await createAgent('used', 'ag_1');
    const managed = await createAgent('managed', 'ag_2');
    await grant({ agent: used, role: 'agent-access', subject: { subject_type: 'user', subject_id: 'alice' } });
    await grant({ agent: managed, role: 'agent-manager', subject: { subject_type: 'team', subject_id: 'eng' } });
    const context = contextFor('alice');

    const can = (agent: AgentRecord, action: 'read' | 'use' | 'manage' | 'delete') =>
      authorizer.canAccessAgent({ context, action, agent });

    expect(await can(created, 'delete')).toBe(true);
    expect(await can(used, 'use')).toBe(true);
    expect(await can(used, 'read')).toBe(true);
    expect(await can(used, 'manage')).toBe(false);
    expect(await can(managed, 'manage')).toBe(true);
    expect(await can(managed, 'delete')).toBe(true);
    expect(await authorizer.canAccessAgent({ context: contextFor('bob'), action: 'use', agent: used })).toBe(false);
  });

  it('lists the agents granted for the action or created by the caller', async () => {
    const granted = await createAgent('granted', 'ag_1');
    const created = await createAgent('created', 'ag_2', 'alice');
    await createAgent('other', 'ag_3');
    await grant({ agent: granted, role: 'agent-manager', subject: { subject_type: 'user', subject_id: 'alice' } });

    const access = await authorizer.listAgentsWithAccess({ context: contextFor('alice'), action: 'manage' });

    expect(access).toEqual({ kind: 'agent_ids', agent_ids: [granted.id], created_by_subject_id: 'alice' });
    expect(await authorizer.listAgentsWithAccess({ context: contextFor('bob'), action: 'use' })).toEqual({
      kind: 'agent_ids',
      agent_ids: [],
      created_by_subject_id: 'bob',
    });
    const listed = await agentStore.listAgents({
      tenant_id: TENANT,
      ids_or_created_by: {
        ids: access.kind === 'agent_ids' ? access.agent_ids : [],
        created_by_subject_id: 'alice',
      },
      agent_name: undefined,
      limit: undefined,
      page_token: undefined,
    });
    expect(listed.data.map(agent => agent.id).sort()).toEqual([granted.id, created.id].sort());
  });

  it('gives agent permissions from ownership and grants, and leaves other resource types to the inner authorizer', async () => {
    const agent = await createAgent('granted', 'ag_1');
    const created = await createAgent('created', 'ag_2', 'alice');
    await grant({ agent, role: 'agent-access', subject: { subject_type: 'user', subject_id: 'alice' } });
    const base = { requestContext: contextFor('alice'), store: agentStore };

    const { permissions } = await authorizer.getPermissions({
      ...base,
      resourceType: 'agent',
      resourceIds: [agent.id, created.id, 'missing'],
    });

    expect(permissions[agent.id]?.sort()).toEqual(['READ', 'USE']);
    expect(permissions[created.id]?.sort()).toEqual(['DELETE', 'MANAGE', 'READ', 'USE']);
    expect(permissions['missing']).toEqual([]);
    expect(
      (
        await authorizer.getPermissions({
          ...base,
          resourceType: 'schedule',
          resourceIds: ['s1'],
          store: new SqliteScheduleStore(db),
        })
      ).permissions,
    ).toEqual({ s1: ['MANAGE'] });
  });

  it("adds the session actions of the caller's agent role to the sessions of that agent", async () => {
    const viewed = await createAgent('viewed', 'ag_1');
    const edited = await createAgent('edited', 'ag_2');
    const accessOnly = await createAgent('access-only', 'ag_3');
    await grant({
      agent: viewed,
      role: 'agent-session-viewer',
      subject: { subject_type: 'user', subject_id: 'alice' },
    });
    await grant({ agent: edited, role: 'agent-session-editor', subject: { subject_type: 'team', subject_id: 'eng' } });
    await grant({ agent: accessOnly, role: 'agent-access', subject: { subject_type: 'user', subject_id: 'alice' } });
    const bind = (session_id: string, agent: AgentRecord | undefined) =>
      sessionStore.createSession({
        tenant_id: TENANT,
        session_id,
        created_by_subject: CREATOR,
        agent:
          agent === undefined
            ? {
                type: 'inline',
                spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
              }
            : { type: 'reference', id: agent.id, name: agent.name },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
    await bind('s-viewed', viewed);
    await bind('s-edited', edited);
    await bind('s-access-only', accessOnly);
    await bind('s-inline', undefined);

    const { permissions } = await authorizer.getPermissions({
      requestContext: contextFor('alice'),
      resourceType: 'session',
      resourceIds: ['s-viewed', 's-edited', 's-access-only', 's-inline', 'missing'],
      store: sessionStore,
      accessControlStore,
    });

    expect(permissions['s-viewed']).toEqual(['READ']);
    // Session mutations stay creator-only, so the editor role is reported for reads only.
    expect(permissions['s-edited']).toEqual(['READ']);
    expect(permissions['s-access-only']).toEqual([]);
    expect(permissions['s-inline']).toEqual([]);
    expect(permissions['missing']).toEqual([]);
  });
});
