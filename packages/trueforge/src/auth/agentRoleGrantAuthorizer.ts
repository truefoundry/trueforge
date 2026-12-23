import type { IAccessControlStore } from '../db/accessControlStore';
import type { AgentRecord, IAgentStore } from '../db/agentStore';
import type { ITeamStore } from '../db/teamStore';
import type { ResolvedPermission, ResolvedPermissions } from '../schemas/permissions';
import { roleActions } from '../schemas/roles';
import {
  callerRoleGrantSubjects,
  type AgentAction,
  type AgentListAccess,
  type Authorizer,
  type GetPermissionsInput,
} from './authorizer';
import type { RequestContext } from './identity';

const RESOLVED_ACTION_BY_AGENT_ACTION: Record<AgentAction, ResolvedPermission> = {
  read: 'READ',
  use: 'USE',
  manage: 'MANAGE',
  delete: 'DELETE',
};

/**
 * Adds what agent role grants allow to an authorizer's agent decisions. Grants only add access:
 * whatever `inner` allows stays allowed.
 */
export class AgentRoleGrantAuthorizer implements Authorizer {
  readonly #inner: Authorizer;
  readonly #accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants' | 'listGrantedResourceIds'>;
  readonly #agentStore: Pick<IAgentStore, 'getExternalIdsByIds'>;
  readonly #teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;

  constructor(input: {
    inner: Authorizer;
    accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants' | 'listGrantedResourceIds'>;
    agentStore: Pick<IAgentStore, 'getExternalIdsByIds'>;
    teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;
  }) {
    this.#inner = input.inner;
    this.#accessControlStore = input.accessControlStore;
    this.#agentStore = input.agentStore;
    this.#teamStore = input.teamStore;
  }

  async listAgentAccess(input: { context: RequestContext; action: AgentAction }): Promise<AgentListAccess> {
    const access = await this.#inner.listAgentAccess(input);
    if (access.kind === 'all') {
      return access;
    }
    const { tenant_id } = input.context;
    const grantedIds = await this.#accessControlStore.listGrantedResourceIds({
      tenant_id,
      resource_type: 'agent',
      action: RESOLVED_ACTION_BY_AGENT_ACTION[input.action],
      subjects: await this.#subjects(input.context),
    });
    const granted = await this.#agentStore.getExternalIdsByIds({ tenant_id, ids: grantedIds });
    return {
      kind: 'agent_external_ids',
      agent_external_ids: [...new Set([...access.agent_external_ids, ...granted.map(agent => agent.external_id)])],
    };
  }

  async canAccessAgent(input: { context: RequestContext; action: AgentAction; agent: AgentRecord }): Promise<boolean> {
    const grants = await this.#grantedActions({ context: input.context, agentIds: [input.agent.id] });
    if (grants[input.agent.id]?.includes(RESOLVED_ACTION_BY_AGENT_ACTION[input.action])) {
      return true;
    }
    return this.#inner.canAccessAgent(input);
  }

  async getPermissions(input: GetPermissionsInput): Promise<ResolvedPermissions> {
    const resolved = await this.#inner.getPermissions(input);
    if (input.resourceType !== 'agent') {
      return resolved;
    }
    const grants = await this.#grantedActions({ context: input.requestContext, agentIds: input.resourceIds });
    const permissions = Object.fromEntries(
      Object.entries(resolved.permissions).map(([id, actions]) => [
        id,
        [...new Set([...actions, ...(grants[id] ?? [])])],
      ]),
    );
    return { type: resolved.type, permissions };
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
