import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session';
import type { IAccessControlStore, RoleGrantSubject } from '../db/accessControlStore';
import type { AgentRecord, IAgentStore } from '../db/agentStore';
import type { IArtifactStore } from '../db/artifactStore';
import type { ISandboxEnvironmentStore } from '../db/sandboxEnvironmentStore';
import type { IScheduleStore } from '../db/scheduleStore';
import type { ITeamStore } from '../db/teamStore';
import {
  AGENT_OWNER_PERMISSIONS,
  AGENT_USE_PERMISSIONS,
  ARTIFACT_OWNER_PERMISSIONS,
  emptyPermissionsByResourceId,
  listPermissionsData,
  roleActions,
  SCHEDULE_OWNER_PERMISSIONS,
  SESSION_OWNER_PERMISSIONS,
  TENANT_CREATE_AGENT_PERMISSIONS,
  TENANT_CREATE_SANDBOX_ENVIRONMENT_PERMISSIONS,
  type ListPermissionsData,
  type ResourcePermission,
} from '../schemas/permissions';
import {
  canEditSchedule,
  canManageOrDeleteEnvironment,
  TRUEFOUNDRY_VIRTUAL_ACCOUNT_SUBJECT_TYPE,
  type RequestContext,
} from './identity';

export type AgentAction = 'read' | 'use' | 'manage' | 'delete';

export type AgentListAccess = { kind: 'all' } | { kind: 'agent_external_ids'; agent_external_ids: readonly string[] };

interface GetPermissionsBase {
  requestContext: RequestContext;
  resourceIds: readonly string[];
}

export type GetPermissionsInput =
  | (GetPermissionsBase & { resourceType: 'agent'; store: IAgentStore })
  | (GetPermissionsBase & { resourceType: 'schedule'; store: IScheduleStore })
  | (GetPermissionsBase & { resourceType: 'sandbox_environment'; store: ISandboxEnvironmentStore })
  | (GetPermissionsBase & {
      resourceType: 'session';
      store: Pick<ISessionStore, 'getOwnedIds'>;
      accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants'>;
    })
  | (GetPermissionsBase & {
      resourceType: 'artifact';
      store: Pick<IArtifactStore, 'getOwnedIds'>;
      accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants'>;
      teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;
    })
  | (GetPermissionsBase & { resourceType: 'tenant' });

export interface Authorizer {
  listAgentAccess(input: { context: RequestContext; action: AgentAction }): Promise<AgentListAccess>;
  canAccessAgent(input: { context: RequestContext; action: AgentAction; agent: AgentRecord }): Promise<boolean>;
  getPermissions(input: GetPermissionsInput): Promise<ListPermissionsData>;
}

/** Schedule MANAGE/DELETE via {@link canEditSchedule} (admin or creator). */
export async function resolveSchedulePermissions(input: {
  requestContext: RequestContext;
  resourceIds: readonly string[];
  store: IScheduleStore;
}): Promise<ListPermissionsData> {
  const data = emptyPermissionsByResourceId(input.resourceIds);
  // Batch ownership columns only (never full manifest/task) and dedupe ids for the IN list.
  const schedules = await input.store.getSchedulesByIds({
    tenant_id: input.requestContext.tenant_id,
    ids: [...new Set(input.resourceIds)],
  });
  for (const schedule of schedules) {
    if (canEditSchedule(input.requestContext, schedule.created_by_subject.subject_id)) {
      data[schedule.id] = [...SCHEDULE_OWNER_PERMISSIONS];
    }
  }
  return listPermissionsData('schedule', data);
}

export async function resolveSandboxEnvironmentPermissions(input: {
  requestContext: RequestContext;
  resourceIds: readonly string[];
  store: ISandboxEnvironmentStore;
}): Promise<ListPermissionsData> {
  const data = emptyPermissionsByResourceId(input.resourceIds);
  const environments = await input.store.getEnvironmentsByIds({
    tenant_id: input.requestContext.tenant_id,
    ids: [...new Set(input.resourceIds)],
  });
  for (const environment of environments) {
    const granted: ResourcePermission[] = [];
    if (
      canManageOrDeleteEnvironment(input.requestContext, { action: 'edit', name: environment.name }) ||
      canManageOrDeleteEnvironment(input.requestContext, { action: 'patch', name: environment.name })
    ) {
      granted.push('MANAGE');
    }
    if (canManageOrDeleteEnvironment(input.requestContext, { action: 'delete', name: environment.name })) {
      granted.push('DELETE');
    }
    data[environment.id] = granted;
  }
  return listPermissionsData('sandbox_environment', data);
}

const OWNER_PERMISSIONS = {
  session: SESSION_OWNER_PERMISSIONS,
  artifact: ARTIFACT_OWNER_PERMISSIONS,
} as const;

/** Union of owner actions for creators and the actions of roles granted to the caller, their teams, or the tenant. */
export async function resolveSharedResourcePermissions(
  input: Extract<GetPermissionsInput, { resourceType: keyof typeof OWNER_PERMISSIONS }>,
): Promise<ListPermissionsData> {
  const { requestContext, resourceIds } = input;
  const { tenant_id } = requestContext;
  // Sessions cannot be shared with teams or virtual accounts, so those grants only count on artifacts.
  const subjects: RoleGrantSubject[] = [{ subject_type: 'tenant', subject_id: tenant_id }];
  if (requestContext.subject.type === 'user') {
    subjects.push({ subject_type: 'user', subject_id: requestContext.subject.id });
    if (input.resourceType === 'artifact') {
      const teamIds = await input.teamStore.getCallerTeamIds({ context: requestContext });
      subjects.push(...teamIds.map((subject_id): RoleGrantSubject => ({ subject_type: 'team', subject_id })));
    }
  }
  if (requestContext.subject.type === TRUEFOUNDRY_VIRTUAL_ACCOUNT_SUBJECT_TYPE && input.resourceType === 'artifact') {
    subjects.push({ subject_type: 'virtual_account', subject_id: requestContext.subject.id });
  }
  const [ownedIds, grants] = await Promise.all([
    input.store.getOwnedIds({ tenant_id, ids: resourceIds, subject_id: requestContext.subject.id }),
    input.accessControlStore.listSubjectRoleGrants({
      tenant_id,
      resource_type: input.resourceType,
      resource_ids: resourceIds,
      subjects,
    }),
  ]);
  const data = emptyPermissionsByResourceId(resourceIds);
  for (const grant of grants) {
    const actions = roleActions({ role: grant.role, resource_type: input.resourceType });
    data[grant.resource_id] = [...new Set([...(data[grant.resource_id] ?? []), ...actions])];
  }
  for (const id of ownedIds) {
    data[id] = [...new Set([...(data[id] ?? []), ...OWNER_PERMISSIONS[input.resourceType]])];
  }
  return listPermissionsData(input.resourceType, data);
}

function tenantCreatePermissions(requestContext: RequestContext): ListPermissionsData {
  return listPermissionsData('tenant', {
    agent: [...TENANT_CREATE_AGENT_PERMISSIONS],
    sandbox_environment: canManageOrDeleteEnvironment(requestContext, { action: 'create' })
      ? [...TENANT_CREATE_SANDBOX_ENVIRONMENT_PERMISSIONS]
      : [],
  });
}

export class TrueForgeAuthorizer implements Authorizer {
  listAgentAccess(): Promise<AgentListAccess> {
    return Promise.resolve({ kind: 'all' });
  }

  canAccessAgent(input: { context: RequestContext; action: AgentAction; agent: AgentRecord }): Promise<boolean> {
    if (input.action === 'read' || input.action === 'use') {
      return Promise.resolve(true);
    }
    return Promise.resolve(input.agent.created_by_subject.subject_id === input.context.subject.id);
  }

  async getPermissions(input: GetPermissionsInput): Promise<ListPermissionsData> {
    if (input.resourceType === 'tenant') {
      return tenantCreatePermissions(input.requestContext);
    }

    if (input.resourceType === 'agent') {
      const data = emptyPermissionsByResourceId(input.resourceIds);
      const ownedIds = await input.store.getOwnedIds({
        tenant_id: input.requestContext.tenant_id,
        ids: input.resourceIds,
        subject_id: input.requestContext.subject.id,
      });
      const owned = new Set(ownedIds);
      for (const id of input.resourceIds) {
        data[id] = owned.has(id) ? [...AGENT_OWNER_PERMISSIONS] : [...AGENT_USE_PERMISSIONS];
      }
      return listPermissionsData('agent', data);
    }

    if (input.resourceType === 'schedule') {
      return resolveSchedulePermissions(input);
    }

    if (input.resourceType === 'sandbox_environment') {
      return resolveSandboxEnvironmentPermissions(input);
    }

    return resolveSharedResourcePermissions(input);
  }
}
