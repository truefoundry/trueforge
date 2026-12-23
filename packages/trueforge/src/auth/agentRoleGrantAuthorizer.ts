import type { IAccessControlStore } from '../db/accessControlStore';
import type { AgentRecord } from '../db/agentStore';
import type { ITeamStore } from '../db/teamStore';
import { AGENT_OWNER_PERMISSIONS, type ResolvedPermission, type ResolvedPermissions } from '../schemas/permissions';
import { roleActions } from '../schemas/roles';
import {
  callerRoleGrantSubjects,
  type AgentAction,
  type AgentListAccess,
  type Authorizer,
  type GetPermissionsInput,
} from './authorizer';
import { hasAdminRole, type RequestContext } from './identity';

const RESOLVED_ACTION_BY_AGENT_ACTION: Record<AgentAction, ResolvedPermission> = {
  read: 'READ',
  use: 'USE',
  manage: 'MANAGE',
  delete: 'DELETE',
};

/**
 * Agent access from TrueForge's own agent role grants, used while agent RBAC is on. The caller may act
 * on an agent they created, on any agent as an admin, and as their agent role grants allow. `inner`
 * is not asked about agents; it still answers for every other resource type.
 */
export class AgentRoleGrantAuthorizer implements Authorizer {
  readonly #inner: Authorizer;
  readonly #accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants' | 'listGrantedResourceIds'>;
  readonly #teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;

  constructor(input: {
    inner: Authorizer;
    accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants' | 'listGrantedResourceIds'>;
    teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;
  }) {
    this.#inner = input.inner;
    this.#accessControlStore = input.accessControlStore;
    this.#teamStore = input.teamStore;
  }

  async listAgentsWithAccess(input: { context: RequestContext; action: AgentAction }): Promise<AgentListAccess> {
    const { context } = input;
    if (hasAdminRole(context)) {
      return { kind: 'all' };
    }
    const agent_ids = await this.#accessControlStore.listGrantedResourceIds({
      tenant_id: context.tenant_id,
      resource_type: 'agent',
      action: RESOLVED_ACTION_BY_AGENT_ACTION[input.action],
      subjects: await this.#subjects(context),
    });
    return { kind: 'agent_ids', agent_ids, created_by_subject_id: context.subject.id };
  }

  async canAccessAgent(input: { context: RequestContext; action: AgentAction; agent: AgentRecord }): Promise<boolean> {
    const { context, agent } = input;
    if (hasAdminRole(context) || agent.created_by_subject.subject_id === context.subject.id) {
      return true;
    }
    const grants = await this.#grantedActions({ context, agentIds: [agent.id] });
    return grants[agent.id]?.includes(RESOLVED_ACTION_BY_AGENT_ACTION[input.action]) ?? false;
  }

  async getPermissions(input: GetPermissionsInput): Promise<ResolvedPermissions> {
    if (input.resourceType !== 'agent') {
      return this.#inner.getPermissions(input);
    }
    const { requestContext, resourceIds } = input;
    const everything = hasAdminRole(requestContext);
    const owned = new Set(
      everything
        ? resourceIds
        : await input.store.getOwnedIds({
            tenant_id: requestContext.tenant_id,
            ids: resourceIds,
            subject_id: requestContext.subject.id,
          }),
    );
    const grants = await this.#grantedActions({ context: requestContext, agentIds: resourceIds });
    const permissions = Object.fromEntries(
      resourceIds.map((id): [string, ResolvedPermission[]] => [
        id,
        [...new Set([...(owned.has(id) ? AGENT_OWNER_PERMISSIONS : []), ...(grants[id] ?? [])])],
      ]),
    );
    return { type: 'agent', permissions };
  }

  #subjects(context: RequestContext) {
    return callerRoleGrantSubjects({ requestContext: context, teamStore: this.#teamStore });
  }

  /** Actions the caller's role grants allow, by agent id. */
  async #grantedActions(input: {
    context: RequestContext;
    agentIds: readonly string[];
  }): Promise<Record<string, ResolvedPermission[]>> {
    const grants = await this.#accessControlStore.listSubjectRoleGrants({
      tenant_id: input.context.tenant_id,
      resource_type: 'agent',
      resource_ids: input.agentIds,
      subjects: await this.#subjects(input.context),
    });
    const actions: Record<string, ResolvedPermission[]> = {};
    for (const grant of grants) {
      actions[grant.resource_id] = [
        ...new Set([
          ...(actions[grant.resource_id] ?? []),
          ...roleActions({ role: grant.role, resource_type: 'agent' }),
        ]),
      ];
    }
    return actions;
  }
}
