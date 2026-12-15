import type { GetOwnedIdsInput } from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import type { IAccessControlStore, ListSubjectRoleGrantsInput } from '../db/accessControlStore';
import type { IArtifactStore } from '../db/artifactStore';
import type { ITeamStore } from '../db/teamStore';
import type { WithTransaction } from '../db/transaction';
import type { IUserStore } from '../db/userStore';
import type { IVirtualAccountStore } from '../db/virtualAccountStore';
import type { ResolvedPermission } from '../schemas/permissions';
import type {
  ListRoleAssignmentsResponse,
  ListRoleAssignmentsResponseItem,
  RoleAssignmentResource,
  RoleAssignmentSubject,
  UpdateRoleAssignmentsRequestGrant,
  UpdateRoleAssignmentsRequestRevocation,
} from '../schemas/roleAssignment';
import { ROLES, RoleSchema } from '../schemas/roles';
import type { Authorizer } from './authorizer';
import type { RequestContext } from './identity';

/** Creator lookups on the resources roles are granted on. */
export type RoleGrantResourceStore = Pick<IArtifactStore, 'getOwnedIds' | 'getCreatorIds'>;

export interface RoleGrantDeps<TTransaction> {
  authorizer: Authorizer;
  accessControlStore: IAccessControlStore<TTransaction>;
  resourceStores: Record<RoleAssignmentResource['resource_type'], RoleGrantResourceStore>;
  teamStore: ITeamStore;
  userStore: IUserStore;
  virtualAccountStore: IVirtualAccountStore;
  withTransaction: WithTransaction<TTransaction>;
}

/** The caller's permissions on resources of `resource_type`. */
export async function resourcePermissions(input: {
  deps: {
    authorizer: Authorizer;
    accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants'>;
    resourceStore: Pick<RoleGrantResourceStore, 'getOwnedIds'>;
    teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;
  };
  context: RequestContext;
  resource_type: RoleAssignmentResource['resource_type'];
  resource_ids: readonly string[];
}): Promise<Record<string, ResolvedPermission[]>> {
  const { deps } = input;
  const { permissions } = await deps.authorizer.getPermissions({
    requestContext: input.context,
    resourceIds: input.resource_ids,
    accessControlStore: deps.accessControlStore,
    resourceType: input.resource_type,
    store: deps.resourceStore,
    teamStore: deps.teamStore,
  });
  return permissions;
}

/** Map key for one subject on one resource. */
function grantKey(input: { resource_id: string; subject_type: string; subject_id: string }) {
  return JSON.stringify([input.resource_id, input.subject_type, input.subject_id]);
}

/** Map key for one subject on one resource id. */
function revocationKey(input: UpdateRoleAssignmentsRequestRevocation) {
  return JSON.stringify([input.resource_id, input.subject_id]);
}

/** 404 when a resource is not visible to the caller, 403 when it is visible without MANAGE. */
function requireManage(input: { permissions: Record<string, ResolvedPermission[]>; resource_ids: readonly string[] }) {
  for (const resource_id of input.resource_ids) {
    const actions = input.permissions[resource_id] ?? [];
    if (actions.length === 0) {
      throw new HTTPException(404, { message: `Resource not found: ${resource_id}` });
    }
    if (!actions.includes('MANAGE')) {
      throw new HTTPException(403, { message: `You cannot manage access to ${resource_id}.` });
    }
  }
}

/** Rejects grants with a role foreign to the resource type, a foreign tenant, or two roles for one subject. */
function validateGrants(input: {
  context: RequestContext;
  grants: readonly UpdateRoleAssignmentsRequestGrant[];
}): void {
  const rolesBySubjectResource = new Map<string, string>();
  for (const { subject, role, resource } of input.grants) {
    if (!ROLES.some(definition => definition.name === role && definition.resource_type === resource.resource_type)) {
      throw new HTTPException(422, {
        message: `Role ${role} cannot be granted on resource type ${resource.resource_type}.`,
      });
    }
    if (subject.subject_type === 'tenant' && subject.subject_id !== input.context.tenant_id) {
      throw new HTTPException(422, { message: 'A tenant subject must be your own tenant.' });
    }
    const key = grantKey({ ...resource, ...subject });
    if ((rolesBySubjectResource.get(key) ?? role) !== role) {
      throw new HTTPException(422, { message: 'A subject can be granted only one role per resource.' });
    }
    rolesBySubjectResource.set(key, role);
  }
}

/**
 * Revokes then grants roles atomically; the caller must hold MANAGE on every resource touched.
 * Changing a subject's role needs a revoke of the existing one in the same call.
 */
export async function updateRoleGrants<TTransaction>(input: {
  deps: RoleGrantDeps<TTransaction>;
  context: RequestContext;
  resource_type: RoleAssignmentResource['resource_type'];
  grants: readonly UpdateRoleAssignmentsRequestGrant[];
  revocations: readonly UpdateRoleAssignmentsRequestRevocation[];
}): Promise<void> {
  const { deps, context, resource_type, grants, revocations } = input;
  const { tenant_id } = context;
  // Reject malformed grants before any lookup.
  validateGrants({ context, grants });

  const resource_ids = [
    ...new Set([
      ...grants.map(({ resource }) => resource.resource_id),
      ...revocations.map(({ resource_id }) => resource_id),
    ]),
  ];
  const resourceStore = deps.resourceStores[resource_type];
  // Ownership and team membership are read once; only role grants are re-read under the lock.
  let ownedIds: Promise<readonly string[]> | undefined;
  let callerTeamIds: Promise<string[]> | undefined;
  const callerDeps = {
    authorizer: deps.authorizer,
    resourceStore: {
      getOwnedIds: (ownedInput: GetOwnedIdsInput) => (ownedIds ??= resourceStore.getOwnedIds(ownedInput)),
    },
    teamStore: {
      getCallerTeamIds: (teamInput: { context: RequestContext }) =>
        (callerTeamIds ??= deps.teamStore.getCallerTeamIds(teamInput)),
    },
  };
  requireManage({
    permissions: await resourcePermissions({
      deps: { ...callerDeps, accessControlStore: deps.accessControlStore },
      context,
      resource_type,
      resource_ids,
    }),
    resource_ids,
  });

  // Granted users, teams, and virtual accounts must exist in the tenant.
  const idsOfType = (subject_type: RoleAssignmentSubject['subject_type']) => [
    ...new Set(grants.flatMap(({ subject }) => (subject.subject_type === subject_type ? [subject.subject_id] : []))),
  ];
  const lookups = [
    { label: 'users', ids: idsOfType('user'), find: deps.userStore.getUsersByIds.bind(deps.userStore) },
    { label: 'teams', ids: idsOfType('team'), find: deps.teamStore.getTeamsByIds.bind(deps.teamStore) },
    {
      label: 'virtual accounts',
      ids: idsOfType('virtual_account'),
      find: deps.virtualAccountStore.getVirtualAccountsByIds.bind(deps.virtualAccountStore),
    },
  ];
  const unknown = await Promise.all(
    lookups.map(async ({ label, ids, find }) => {
      if (ids.length === 0) {
        return { label, ids };
      }
      const knownIds = new Set((await find({ context, ids })).map(({ id }) => id));
      return { label, ids: ids.filter(id => !knownIds.has(id)) };
    }),
  );
  for (const { label, ids } of unknown) {
    if (ids.length > 0) {
      throw new HTTPException(422, { message: `Unknown ${label}: ${ids.join(', ')}` });
    }
  }

  // Resource creators already have access, so they cannot be granted a role.
  const creatorIdByResourceId = await resourceStore.getCreatorIds({
    tenant_id,
    resource_ids: grants.map(({ resource }) => resource.resource_id),
  });
  if (grants.some(({ subject, resource }) => creatorIdByResourceId.get(resource.resource_id) === subject.subject_id)) {
    throw new HTTPException(422, { message: 'The resource creator already has access.' });
  }

  // Index the update so existing roles can be checked under lock.
  const revokedKeys = new Set(revocations.map(revocationKey));
  const grantedRoles = new Map(
    grants.map(({ subject, role, resource }) => [grantKey({ ...resource, ...subject }), role]),
  );

  await deps.withTransaction(async transaction => {
    // Locks every touched resource, even for revoke-only updates, so a revoke cannot miss a concurrent grant.
    const existing = await deps.accessControlStore.listSubjectRoleGrantsForUpdate(
      { tenant_id, resource_type, resource_ids, subjects: grants.map(({ subject }) => subject) },
      transaction,
    );
    // Recheck under the lock so a revocation committed since the first check is honored.
    const lockedAccessControlStore = {
      listSubjectRoleGrants: (grantsInput: ListSubjectRoleGrantsInput) =>
        deps.accessControlStore.listSubjectRoleGrantsForUpdate(grantsInput, transaction),
    };
    requireManage({
      permissions: await resourcePermissions({
        deps: { ...callerDeps, accessControlStore: lockedAccessControlStore },
        context,
        resource_type,
        resource_ids,
      }),
      resource_ids,
    });
    for (const record of existing) {
      const role = grantedRoles.get(grantKey(record));
      if (role !== undefined && role !== record.role && !revokedKeys.has(revocationKey(record))) {
        throw new HTTPException(409, {
          message: `${record.subject_id} already holds ${record.role} on ${record.resource_id}; revoke it to change the role.`,
        });
      }
    }
    // Apply revocations before grants so a role change replaces the old role.
    await deps.accessControlStore.deleteRoleGrants({ tenant_id, revocations }, transaction);
    await deps.accessControlStore.createRoleGrants(
      { tenant_id, grants: grants.map(({ subject, role, resource }) => ({ ...resource, subject, role })) },
      transaction,
    );
  });
}

/** Subjects granted a role on the resource. Needs READ; 404 without access, 403 without READ. */
export async function listRoleAssignments<TTransaction>(input: {
  deps: RoleGrantDeps<TTransaction>;
  context: RequestContext;
  resource_type: RoleAssignmentResource['resource_type'];
  resource_id: string;
  limit: number;
  page_token: string | undefined;
}): Promise<ListRoleAssignmentsResponse> {
  const { deps, context, resource_type, resource_id } = input;
  const { tenant_id } = context;
  const permissions = await resourcePermissions({
    deps: { ...deps, resourceStore: deps.resourceStores[resource_type] },
    context,
    resource_type,
    resource_ids: [resource_id],
  });
  const actions = permissions[resource_id] ?? [];
  if (actions.length === 0) {
    throw new HTTPException(404, { message: `Resource not found: ${resource_id}` });
  }
  if (!actions.includes('READ')) {
    throw new HTTPException(403, { message: `You cannot list role assignments on ${resource_id}.` });
  }

  const { data, pagination } = await deps.accessControlStore.listResourceRoleGrants({
    tenant_id,
    resource_type,
    resource_id,
    limit: input.limit,
    page_token: input.page_token,
  });
  const grants = data.flatMap(grant => {
    const role = RoleSchema.safeParse(grant.role);
    return role.success ? [{ ...grant, role: role.data }] : [];
  });
  const idsOfType = (subject_type: RoleAssignmentSubject['subject_type']) =>
    grants.flatMap(grant => (grant.subject_type === subject_type ? [grant.subject_id] : []));
  const userIds = idsOfType('user');
  const teamIds = idsOfType('team');
  const virtualAccountIds = idsOfType('virtual_account');
  const [users, teams, virtualAccounts] = await Promise.all([
    userIds.length > 0 ? deps.userStore.getUsersByIds({ context, ids: userIds }) : [],
    teamIds.length > 0 ? deps.teamStore.getTeamsByIds({ context, ids: teamIds }) : [],
    virtualAccountIds.length > 0
      ? deps.virtualAccountStore.getVirtualAccountsByIds({ context, ids: virtualAccountIds })
      : [],
  ]);
  // Blank names are dropped so the subject id is shown instead.
  const namesById = (entries: { id: string; display_name: string }[]) =>
    new Map(entries.filter(entry => entry.display_name.trim() !== '').map(entry => [entry.id, entry.display_name]));
  const displayNames = {
    user: namesById(users),
    team: namesById(teams),
    virtual_account: namesById(virtualAccounts),
  };
  const assignments = grants.map(({ subject_type, subject_id, role, created_at }): ListRoleAssignmentsResponseItem => ({
    subject: {
      subject_type,
      subject_id,
      subject_display_name:
        (subject_type === 'tenant' ? undefined : displayNames[subject_type].get(subject_id)) ?? subject_id,
    },
    role,
    created_at,
  }));
  return { data: assignments, pagination };
}
