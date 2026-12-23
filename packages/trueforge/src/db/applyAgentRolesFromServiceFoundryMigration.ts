import type { Role } from '../schemas/roles';
import type {
  AgentRoleGrantsResponse,
  TrueFoundryServiceFoundryServerClient,
} from '../truefoundry/TrueFoundryServiceFoundryServerClient';
import type { AccessControlSubjectType, IAccessControlStore, RoleGrantSubject } from './accessControlStore';
import type { AgentRolesMigrationRow, IAgentRolesMigrationStore } from './agentStore';
import type { WithTransaction } from './transaction';

/** Agents per ServiceFoundry call. It accepts at most 100 ids; fewer keep the query string short. */
const BATCH_SIZE = 50;

/** ServiceFoundry managers also saw every session of the agent; the TrueForge manager role no longer does. */
const ROLES_BY_SERVICEFOUNDRY_ROLE: ReadonlyMap<string, readonly Role[]> = new Map([
  ['agent-access', ['agent-access']],
  ['agent-manager', ['agent-session-viewer', 'agent-manager']],
]);

const SUBJECT_TYPES_BY_SERVICEFOUNDRY_SUBJECT_TYPE: ReadonlyMap<string, AccessControlSubjectType> = new Map([
  ['user', 'user'],
  ['team', 'team'],
  ['serviceaccount', 'virtual_account'],
]);

interface AgentRoleGrant {
  tenant_id: string;
  resource_id: string;
  subject: RoleGrantSubject;
  role: Role;
}

/**
 * TrueForge role grants for the ServiceFoundry grants of `agents`. Custom roles and subject types
 * TrueForge does not support are dropped, as are agents ServiceFoundry reports under another tenant.
 */
export function toAgentRoleGrants(input: {
  agents: readonly AgentRolesMigrationRow[];
  response: AgentRoleGrantsResponse;
}): AgentRoleGrant[] {
  const grants = new Map<string, AgentRoleGrant>();
  for (const remote of input.response.agents) {
    const agent = input.agents.find(
      candidate => candidate.external_id === remote.agentId && candidate.tenant_id === remote.tenantName,
    );
    if (agent === undefined) {
      continue;
    }
    for (const grant of remote.grants) {
      const subject_type = SUBJECT_TYPES_BY_SERVICEFOUNDRY_SUBJECT_TYPE.get(grant.subjectType);
      if (subject_type === undefined) {
        continue;
      }
      for (const role of ROLES_BY_SERVICEFOUNDRY_ROLE.get(grant.roleId) ?? []) {
        const subject = { subject_type, subject_id: grant.subjectId };
        const key = JSON.stringify([agent.id, subject_type, grant.subjectId, role]);
        grants.set(key, { tenant_id: agent.tenant_id, resource_id: agent.id, subject, role });
      }
    }
  }
  return [...grants.values()];
}

/**
 * Copies the ServiceFoundry role grants of every agent with an `external_id` and no `roles_migrated_at`
 * into the access control store, a batch at a time, until none is left. ServiceFoundry is called before
 * a batch's transaction opens, and each batch commits on its own, so a failed run resumes where it stopped.
 */
export async function applyAgentRolesFromServiceFoundryMigration<TTransaction>(input: {
  agentStore: IAgentRolesMigrationStore<TTransaction>;
  accessControlStore: IAccessControlStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  client: Pick<TrueFoundryServiceFoundryServerClient, 'listAgentRoleGrants'>;
}): Promise<void> {
  const { agentStore, accessControlStore, client } = input;
  let agentCount = 0;
  let grantCount = 0;
  for (;;) {
    const agents = await agentStore.listAgentsWithUnmigratedRoles({ limit: BATCH_SIZE });
    if (agents.length === 0) {
      break;
    }
    const response = await client.listAgentRoleGrants({ externalIds: agents.map(agent => agent.external_id) });
    const grants = toAgentRoleGrants({ agents, response });
    await input.withTransaction(async transaction => {
      for (const tenant_id of new Set(grants.map(grant => grant.tenant_id))) {
        await accessControlStore.createRoleGrants(
          {
            tenant_id,
            grants: grants
              .filter(grant => grant.tenant_id === tenant_id)
              .map(({ resource_id, subject, role }) => ({ resource_type: 'agent', resource_id, subject, role })),
          },
          transaction,
        );
      }
      await agentStore.markAgentRolesMigrated({ ids: agents.map(agent => agent.id) }, transaction);
    });
    agentCount += agents.length;
    grantCount += grants.length;
  }
  console.log(`agent-roles-from-servicefoundry migration: agents=${String(agentCount)} grants=${String(grantCount)}`);
}
