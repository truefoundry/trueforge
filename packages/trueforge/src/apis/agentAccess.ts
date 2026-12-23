/**
 * Agent store reads narrowed by the authorizer, shared by the agent, session,
 * and schedule handlers. Lives in the API layer because stores must stay free
 * of request identity.
 */
import type { TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import { callerRoleGrantSubjects, type AgentAction, type AgentListAccess, type Authorizer } from '../auth/authorizer';
import type { RequestContext } from '../auth/identity';
import type { IAccessControlStore } from '../db/accessControlStore';
import type { AgentRecord, IAgentStore } from '../db/agentStore';
import { EmptyTeamStore, type ITeamStore } from '../db/teamStore';
import { agentRolesGrantingSessionAction } from '../schemas/roles';
import type { SessionGrantSubject } from '../schemas/sessionGrant';

/** The agent only when the caller may act on it, so callers answer 404 for missing and forbidden alike. */
export async function agentIfAccessible(input: {
  authorizer: Authorizer;
  context: RequestContext;
  action: AgentAction;
  agent: AgentRecord | undefined;
}): Promise<AgentRecord | undefined> {
  if (input.agent === undefined) {
    return undefined;
  }
  const allowed = await input.authorizer.canAccessAgent({
    context: input.context,
    action: input.action,
    agent: input.agent,
  });
  return allowed ? input.agent : undefined;
}

/** Resolve the authorizer list scope against the agent store without extra store filters. */
export async function listAccessibleAgents<TTransaction>(input: {
  store: IAgentStore<TTransaction>;
  context: RequestContext;
  authorizer: Authorizer;
  action: AgentAction;
  agent_name: string | undefined;
  limit: number | undefined;
  page_token: string | undefined;
}): Promise<{ data: AgentRecord[]; pagination: TokenPagination }> {
  const access = await input.authorizer.listAgentsWithAccess({ context: input.context, action: input.action });
  if (access.kind === 'all') {
    return input.store.listAgents({
      tenant_id: input.context.tenant_id,
      agent_name: input.agent_name,
      limit: input.limit,
      page_token: input.page_token,
    });
  }
  return input.store.listAgents({
    tenant_id: input.context.tenant_id,
    ...agentFilterOf(access),
    agent_name: input.agent_name,
    limit: input.limit,
    page_token: input.page_token,
  });
}

/** The agent store filter for a list scope that is not `all`. */
function agentFilterOf(access: Exclude<AgentListAccess, { kind: 'all' }>) {
  return access.kind === 'agent_ids'
    ? { ids_or_created_by: { ids: access.agent_ids, created_by_subject_id: access.created_by_subject_id } }
    : { external_ids: access.agent_external_ids };
}

/**
 * Resolve only explicit manage grants to internal ids. An `all` scope does not
 * identify explicit grants and must not widen related-resource visibility.
 */
export async function resolveManagedAgentIds<TTransaction>(input: {
  store: IAgentStore<TTransaction>;
  context: RequestContext;
  authorizer: Authorizer;
}): Promise<string[]> {
  const { store, context, authorizer } = input;
  const access = await authorizer.listAgentsWithAccess({ context, action: 'manage' });
  if (access.kind === 'all') {
    return [];
  }
  const { data } = await store.listAgents({
    tenant_id: context.tenant_id,
    ...agentFilterOf(access),
    agent_name: undefined,
    limit: undefined,
    page_token: undefined,
  });
  return data.map(agent => agent.id);
}

/**
 * Who may see metrics covering other users' sessions on an agent: whoever may manage
 * that agent. The per-agent check is the only sound one, since an `all` list scope
 * says nothing about the caller's rights on a given agent. Aggregates only -
 * individual sessions stay creator-scoped.
 */
export async function canReadAgentAggregates<TTransaction>(input: {
  store: IAgentStore<TTransaction>;
  context: RequestContext;
  authorizer: Authorizer;
  agent_id: string;
}): Promise<boolean> {
  const { store, context, authorizer, agent_id } = input;
  const agent = await store.getAgent({ tenant_id: context.tenant_id, id: agent_id });
  if (agent === undefined) {
    return false;
  }
  return authorizer.canAccessAgent({ context, action: 'manage', agent });
}

/** Related rows are readable by their creator or a manager of the bound named agent. */
export async function canReadAgentBoundResource<TTransaction>(input: {
  store: IAgentStore<TTransaction>;
  context: RequestContext;
  authorizer: Authorizer;
  created_by_subject_id: string;
  agent_id: string | undefined;
}): Promise<boolean> {
  const { store, context, authorizer, created_by_subject_id, agent_id } = input;
  if (created_by_subject_id === context.subject.id) {
    return true;
  }
  if (agent_id === undefined) {
    return false;
  }
  const managedAgentIds = await resolveManagedAgentIds({ store, context, authorizer });
  return managedAgentIds.includes(agent_id);
}

/** Agent roles that let the holder read the agent's sessions: `agent-session-viewer` and `agent-session-editor`. */
const SESSION_READ_ROLES = agentRolesGrantingSessionAction('READ');

type CallerTeamStore = Pick<ITeamStore, 'getCallerTeamIds'> | undefined;

function callerSubjects(input: { context: RequestContext; teamStore: CallerTeamStore }) {
  return callerRoleGrantSubjects({
    requestContext: input.context,
    teamStore: input.teamStore ?? new EmptyTeamStore(),
  });
}

/**
 * Ids of the agents whose sessions the caller may read: through agent role grants when `agentRolesEnabled`,
 * otherwise the agents the authorizer says they manage.
 */
export async function listAgentIdsWithSessionAccess<TTransaction>(input: {
  accessControlStore: IAccessControlStore<TTransaction>;
  teamStore: CallerTeamStore;
  store: IAgentStore<TTransaction>;
  authorizer: Authorizer;
  agentRolesEnabled: boolean | undefined;
  context: RequestContext;
}): Promise<string[]> {
  if (input.agentRolesEnabled !== true) {
    return resolveManagedAgentIds(input);
  }
  return input.accessControlStore.listGrantedResourceIds({
    tenant_id: input.context.tenant_id,
    resource_type: 'agent',
    roles: SESSION_READ_ROLES,
    subjects: await callerSubjects(input),
  });
}

/**
 * Sessions of the bound agent are readable by their creator and, when `agentRolesEnabled`, by agent role
 * grants on that agent; otherwise by a manager of the agent, as the authorizer decides.
 */
export async function canReadAgentBoundSession<TTransaction>(input: {
  accessControlStore: IAccessControlStore<TTransaction>;
  teamStore: CallerTeamStore;
  store: IAgentStore<TTransaction>;
  authorizer: Authorizer;
  agentRolesEnabled: boolean | undefined;
  context: RequestContext;
  created_by_subject_id: string;
  agent_id: string | undefined;
}): Promise<boolean> {
  if (input.agentRolesEnabled !== true) {
    return canReadAgentBoundResource(input);
  }
  const { accessControlStore, context, agent_id } = input;
  if (input.created_by_subject_id === context.subject.id) {
    return true;
  }
  if (agent_id === undefined) {
    return false;
  }
  const grants = await accessControlStore.listSubjectRoleGrants({
    tenant_id: context.tenant_id,
    resource_type: 'agent',
    resource_ids: [agent_id],
    subjects: await callerSubjects(input),
  });
  return grants.some(grant => SESSION_READ_ROLES.some(role => role === grant.role));
}

/**
 * Session conversation reads (get session, list events/turns): the creator, anyone the session is
 * shared with (their own `user` grant, or a `tenant` grant), and holders of an agent role that reads
 * the bound agent's sessions, or managers of the agent while `agentRolesEnabled` is off. Mutating ops,
 * subscribe, and sandbox downloads stay creator-only on purpose. The manager check runs last because it
 * may call the authorizer's remote backend.
 */
export async function canReadSession<TTransaction>(input: {
  session_id: string;
  accessControlStore: IAccessControlStore<TTransaction>;
  teamStore: CallerTeamStore;
  store: IAgentStore<TTransaction>;
  authorizer: Authorizer;
  agentRolesEnabled: boolean | undefined;
  context: RequestContext;
  created_by_subject_id: string;
  agent_id: string | undefined;
}): Promise<boolean> {
  const { context } = input;
  if (input.created_by_subject_id === context.subject.id) {
    return true;
  }
  // A `user` grant only matches user callers; service accounts and agents read through `tenant` grants.
  const subjects: SessionGrantSubject[] = [{ subject_type: 'tenant', subject_id: context.tenant_id }];
  if (context.subject.type === 'user') {
    subjects.push({ subject_type: 'user', subject_id: context.subject.id });
  }
  const grants = await input.accessControlStore.listAccessGrants({
    tenant_id: context.tenant_id,
    session_ids: [input.session_id],
    subjects,
  });
  if (grants.length > 0) {
    return true;
  }
  return canReadAgentBoundSession(input);
}
