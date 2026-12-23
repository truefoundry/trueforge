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

/** Allows nothing itself, like a caller with no ServiceFoundry access except to `ag_inner`. */
const inner: Authorizer = {
  listAgentAccess: () => Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: ['ag_inner'] }),
  canAccessAgent: ({ agent }) => Promise.resolve(agent.external_id === 'ag_inner'),
  getPermissions: ({ resourceIds, resourceType }) =>
    Promise.resolve({
      type: resourceType,
      permissions: Object.fromEntries(resourceIds.map(id => [id, id === 'inner-id' ? ['USE' as const] : []])),
    }),
};

describe('AgentRoleGrantAuthorizer', () => {
  let db: Kysely<Database>;
  let accessControlStore: SqliteAccessControlStore;
  let agentStore: SqliteAgentStore;
  let authorizer: AgentRoleGrantAuthorizer;

  async function createAgent(name: string, external_id: string): Promise<AgentRecord> {
    return agentStore.createAgent({
      tenant_id: TENANT,
      name,
      description: '',
      manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
      external_id,
      created_by_subject: CREATOR,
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
    authorizer = new AgentRoleGrantAuthorizer({ inner, accessControlStore, agentStore, teamStore });
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('allows the actions a role granted to the user or their team gives, and nothing else', async () => {
    const used = await createAgent('used', 'ag_1');
    const managed = await createAgent('managed', 'ag_2');
    await grant({ agent: used, role: 'agent-access', subject: { subject_type: 'user', subject_id: 'alice' } });
    await grant({ agent: managed, role: 'agent-manager', subject: { subject_type: 'team', subject_id: 'eng' } });
    const context = contextFor('alice');

    const can = (agent: AgentRecord, action: 'read' | 'use' | 'manage' | 'delete') =>
      authorizer.canAccessAgent({ context, action, agent });

    expect(await can(used, 'use')).toBe(true);
    expect(await can(used, 'read')).toBe(true);
    expect(await can(used, 'manage')).toBe(false);
    expect(await can(managed, 'manage')).toBe(true);
    expect(await can(managed, 'delete')).toBe(true);
    expect(await authorizer.canAccessAgent({ context: contextFor('bob'), action: 'use', agent: used })).toBe(false);
  });

  it('keeps what the inner authorizer allows', async () => {
    const innerAgent = await createAgent('inner', 'ag_inner');

    expect(await authorizer.canAccessAgent({ context: contextFor('alice'), action: 'use', agent: innerAgent })).toBe(
      true,
    );
  });

  it('adds granted agents to the listed external ids', async () => {
    const granted = await createAgent('granted', 'ag_1');
    await createAgent('other', 'ag_2');
    await grant({ agent: granted, role: 'agent-manager', subject: { subject_type: 'user', subject_id: 'alice' } });

    const access = await authorizer.listAgentAccess({ context: contextFor('alice'), action: 'manage' });

    expect(access).toEqual({ kind: 'agent_external_ids', agent_external_ids: ['ag_inner', 'ag_1'] });
    expect(await authorizer.listAgentAccess({ context: contextFor('alice'), action: 'delete' })).toMatchObject({
      agent_external_ids: ['ag_inner', 'ag_1'],
    });
    expect(await authorizer.listAgentAccess({ context: contextFor('bob'), action: 'use' })).toEqual({
      kind: 'agent_external_ids',
      agent_external_ids: ['ag_inner'],
    });
  });

  it('merges granted actions into agent permissions and leaves other resource types alone', async () => {
    const agent = await createAgent('granted', 'ag_1');
    await grant({ agent, role: 'agent-manager', subject: { subject_type: 'user', subject_id: 'alice' } });
    const base = { requestContext: contextFor('alice'), resourceIds: [agent.id, 'inner-id'], store: agentStore };

    const { permissions } = await authorizer.getPermissions({ ...base, resourceType: 'agent' });

    expect(permissions[agent.id]?.sort()).toEqual(['DELETE', 'MANAGE', 'READ', 'USE']);
    expect(permissions['inner-id']).toEqual(['USE']);
  });
});
