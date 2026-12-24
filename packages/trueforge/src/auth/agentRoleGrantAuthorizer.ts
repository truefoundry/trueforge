import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session';
import type { IAccessControlStore } from '../db/accessControlStore';
import type { AgentRecord } from '../db/agentStore';
import type { ITeamStore } from '../db/teamStore';
import type { ResolvedPermission, ResolvedPermissions } from '../schemas/permissions';
import { agentRoleSessionActions, roleActions } from '../schemas/roles';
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
 * Session actions agent roles are reported for. Session mutations (resume, edit, cancel, share) stay
 * creator-only, so `agent-session-editor`'s MANAGE is not reported until those routes honor it.
 */
const ENFORCED_SESSION_ACTIONS: readonly ResolvedPermission[] = ['READ'];

/** An agent's creator holds the `agent-manager` role on it by default, without a grant. */
const CREATOR_ACTIONS = roleActions({ role: 'agent-manager', resource_type: 'agent' });

/**
 * Agent access from TrueForge's own agent role grants, used while agent RBAC is on. The caller may act
 * on an agent they created (as its `agent-manager` by default), on any agent as an admin, and as their agent
 * role grants allow. `inner`
 * is not asked about agents; it still answers for every other resource type. Session permissions add
 * what the caller's role on the session's agent allows (`agent-session-viewer`, `agent-session-editor`).
 */
export class AgentRoleGrantAuthorizer implements Authorizer {
  readonly #inner: Authorizer;
  readonly #accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants' | 'listGrantedResourceIds'>;
  readonly #teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;
  readonly #sessionStore: Pick<ISessionStore, 'getAgentIdsByIds'>;

  constructor(input: {
    inner: Authorizer;
    accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants' | 'listGrantedResourceIds'>;
    teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;
    sessionStore: Pick<ISessionStore, 'getAgentIdsByIds'>;
  }) {
    this.#inner = input.inner;
    this.#accessControlStore = input.accessControlStore;
    this.#teamStore = input.teamStore;
    this.#sessionStore = input.sessionStore;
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
    if (hasAdminRole(context)) {
      return true;
    }
    const action = RESOLVED_ACTION_BY_AGENT_ACTION[input.action];
    if (agent.created_by_subject.subject_id === context.subject.id && CREATOR_ACTIONS.includes(action)) {
      return true;
    }
    const grants = await this.#grantedActions({ context, agentIds: [agent.id] });
    return grants[agent.id]?.includes(action) ?? false;
  }

  async getPermissions(input: GetPermissionsInput): Promise<ResolvedPermissions> {
    if (input.resourceType === 'session') {
      return this.#withAgentRoleSessionPermissions({ input, resolved: await this.#inner.getPermissions(input) });
    }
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
        [...new Set([...(owned.has(id) ? CREATOR_ACTIONS : []), ...(grants[id] ?? [])])],
      ]),
    );
    return { type: 'agent', permissions };
  }

  /** `resolved` session permissions plus what the caller's role on each session's agent allows. */
  async #withAgentRoleSessionPermissions(args: {
    input: Extract<GetPermissionsInput, { resourceType: 'session' }>;
    resolved: ResolvedPermissions;
  }): Promise<ResolvedPermissions> {
    const { input, resolved } = args;
    const { requestContext, resourceIds } = input;
    const { tenant_id } = requestContext;
    const agentIdBySessionId = await this.#sessionStore.getAgentIdsByIds({ tenant_id, ids: resourceIds });
    const agentIds = [...new Set(agentIdBySessionId.values())];
    if (agentIds.length === 0) {
      return resolved;
    }
    const grants = await this.#accessControlStore.listSubjectRoleGrants({
      tenant_id,
      resource_type: 'agent',
      resource_ids: agentIds,
      subjects: await this.#subjects(requestContext),
    });
    const permissions = Object.fromEntries(
      Object.entries(resolved.permissions).map(([sessionId, actions]): [string, ResolvedPermission[]] => {
        const agentId = agentIdBySessionId.get(sessionId);
        const fromRoles = grants
          .filter(grant => grant.resource_id === agentId)
          .flatMap(grant => agentRoleSessionActions(grant.role))
          .filter(action => ENFORCED_SESSION_ACTIONS.includes(action));
        return [sessionId, [...new Set([...actions, ...fromRoles])]];
      }),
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
