import type { GetOwnedIdsInput } from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import {
  ALL_USERS_SUBJECT_ID,
  type IAccessControlStore,
  type ListSubjectRoleGrantsInput,
  type RoleGrantSubject,
} from '../db/accessControlStore';
import type { IResourceOwnershipStore } from '../db/resourceOwnershipStore';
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
import { ROLE_SUBJECT_TYPES, ROLES, RoleSchema, type RoleResourceType } from '../schemas/roles';
import type { Authorizer } from './authorizer';
import type { RequestContext } from './identity';

export interface RoleGrantDeps<TTransaction> {
  authorizer: Authorizer;
  accessControlStore: IAccessControlStore<TTransaction>;
  /** Roles can be assigned only on resource types with a store here. */
  resourceStores: Partial<Record<RoleResourceType, IResourceOwnershipStore>>;
  teamStore: ITeamStore;
  userStore: IUserStore;
  virtualAccountStore: IVirtualAccountStore;
  withTransaction: WithTransaction<TTransaction>;
}

/** A role assignment resource of any role resource type. */
interface RoleResource extends Omit<RoleAssignmentResource, 'resource_type'> {
  resource_type: RoleResourceType;
}

/** A requested grant on a resource of any role resource type. */
export interface RoleGrant extends Omit<UpdateRoleAssignmentsRequestGrant, 'resource'> {
  resource: RoleResource;
}

const ROLE_RESOURCE_TYPES = [...new Set(ROLES.map(role => role.resource_type))];

/** The store of `resource_type`; 422 when roles cannot be assigned on it. */
function resourceStoreOf(input: {
  resourceStores: RoleGrantDeps<unknown>['resourceStores'];
  resource_type: RoleResourceType;
}): IResourceOwnershipStore {
  const store = input.resourceStores[input.resource_type];
  if (store === undefined) {
    throw new HTTPException(422, {
      message: `Role assignments are not supported on resource type ${input.resource_type}.`,
    });
  }
  return store;
}

/** The caller's permissions on resources of `resource_type`. */
export async function resourcePermissions(input: {
  deps: {
    authorizer: Authorizer;
    accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants'>;
    resourceStore: Pick<IResourceOwnershipStore, 'getOwnedIds'>;
    teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;
  };
  context: RequestContext;
  resource_type: RoleResourceType;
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
function grantKey(input: { resource_type: string; resource_id: string; subject_type: string; subject_id: string }) {
  return JSON.stringify([input.resource_type, input.resource_id, input.subject_type, input.subject_id]);
}

/** Map key for one subject on one resource id. */
function revocationKey(input: UpdateRoleAssignmentsRequestRevocation) {
  return JSON.stringify([input.resource_id, input.subject_id]);
}

/** Distinct ids of `subjects` of `subject_type` to look up; a `user` `*` is everyone, not a user. */
function subjectIdsOfType(input: {
  subjects: readonly RoleGrantSubject[];
  subject_type: RoleGrantSubject['subject_type'];
}) {
  return [
    ...new Set(
      input.subjects.flatMap(subject =>
        subject.subject_type === input.subject_type &&
        !(subject.subject_type === 'user' && subject.subject_id === ALL_USERS_SUBJECT_ID)
          ? [subject.subject_id]
          : [],
      ),
    ),
  ];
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

/**
 * Rejects grants on an unsupported resource type, with a role or subject type foreign to the resource type,
 * or two roles for one subject.
 */
function validateGrants(input: {
  resourceStores: RoleGrantDeps<unknown>['resourceStores'];
  grants: readonly RoleGrant[];
}): void {
  const rolesBySubjectResource = new Map<string, string>();
  for (const { subject, role, resource } of input.grants) {
    resourceStoreOf({ resourceStores: input.resourceStores, resource_type: resource.resource_type });
    if (!ROLES.some(definition => definition.name === role && definition.resource_type === resource.resource_type)) {
      throw new HTTPException(422, {
        message: `Role ${role} cannot be granted on resource type ${resource.resource_type}.`,
      });
    }
    if (!ROLE_SUBJECT_TYPES[resource.resource_type].includes(subject.subject_type)) {
      throw new HTTPException(422, {
        message: `A ${subject.subject_type} cannot be granted a role on resource type ${resource.resource_type}.`,
      });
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
  grants: readonly RoleGrant[];
  revocations: readonly UpdateRoleAssignmentsRequestRevocation[];
}): Promise<void> {
  const { deps, context, grants, revocations } = input;
  const { tenant_id } = context;
  // Reject malformed grants before any lookup.
  validateGrants({ resourceStores: deps.resourceStores, grants });

  // Revocations carry no resource type, so each store is asked which revoked ids it holds; an id held by
  // several types needs MANAGE on each. The same per-type lookup returns the granted resources' creators.
  const revokedIds = [...new Set(revocations.map(({ resource_id }) => resource_id))];
  const targets = (
    await Promise.all(
      ROLE_RESOURCE_TYPES.map(async resource_type => {
        const store = deps.resourceStores[resource_type];
        const grantedIds = grants.flatMap(({ resource }) =>
          resource.resource_type === resource_type ? [resource.resource_id] : [],
        );
        const lookupIds = [...new Set([...grantedIds, ...revokedIds])];
        if (store === undefined || lookupIds.length === 0) {
          return [];
        }
        const creatorIds = await store.getCreatorIds({ tenant_id, resource_ids: lookupIds });
        const resource_ids = [...new Set([...grantedIds, ...revokedIds.filter(id => creatorIds.has(id))])];
        return resource_ids.length === 0 ? [] : [{ resource_type, store, resource_ids, creatorIds }];
      }),
    )
  ).flat();
  const targetIds = new Set(targets.flatMap(({ resource_ids }) => resource_ids));
  const missingId = revokedIds.find(id => !targetIds.has(id));
  if (missingId !== undefined) {
    throw new HTTPException(404, { message: `Resource not found: ${missingId}` });
  }

  // Ownership and team membership are read once; only role grants are re-read under the lock.
  let callerTeamIds: Promise<string[]> | undefined;
  const teamStore = {
    getCallerTeamIds: (teamInput: { context: RequestContext }) =>
      (callerTeamIds ??= deps.teamStore.getCallerTeamIds(teamInput)),
  };
  const checks = targets.map(({ resource_type, store, resource_ids }) => {
    let ownedIds: Promise<readonly string[]> | undefined;
    const resourceStore = {
      getOwnedIds: (ownedInput: GetOwnedIdsInput) => (ownedIds ??= store.getOwnedIds(ownedInput)),
    };
    return {
      resource_ids,
      permissions: (accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants'>) =>
        resourcePermissions({
          deps: { authorizer: deps.authorizer, accessControlStore, resourceStore, teamStore },
          context,
          resource_type,
          resource_ids,
        }),
    };
  });
  const checked = await Promise.all(
    checks.map(async ({ resource_ids, permissions }) => ({
      resource_ids,
      permissions: await permissions(deps.accessControlStore),
    })),
  );
  for (const check of checked) {
    requireManage(check);
  }

  // Granted users, teams, and virtual accounts must exist in the tenant.
  const idsOfType = (subject_type: RoleAssignmentSubject['subject_type']) =>
    subjectIdsOfType({ subjects: grants.map(({ subject }) => subject), subject_type });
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
  const creatorIdsByType = new Map(targets.map(({ resource_type, creatorIds }) => [resource_type, creatorIds]));
  if (
    grants.some(
      ({ subject, resource }) =>
        creatorIdsByType.get(resource.resource_type)?.get(resource.resource_id) === subject.subject_id,
    )
  ) {
    throw new HTTPException(422, { message: 'The resource creator already has access.' });
  }

  // Index the update so existing roles can be checked under lock.
  const revokedKeys = new Set(revocations.map(revocationKey));
  const grantedRoles = new Map(
    grants.map(({ subject, role, resource }) => [grantKey({ ...resource, ...subject }), role]),
  );

  await deps.withTransaction(async transaction => {
    // Locks every touched resource, even for revoke-only updates, so a revoke cannot miss a concurrent grant.
    // Types are locked one after another in a fixed order so overlapping updates cannot deadlock.
    const existing = [];
    for (const { resource_type, resource_ids } of targets) {
      const subjects = grants.flatMap(({ subject, resource }) =>
        resource.resource_type === resource_type ? [subject] : [],
      );
      const records = await deps.accessControlStore.listSubjectRoleGrantsForUpdate(
        { tenant_id, resource_type, resource_ids, subjects },
        transaction,
      );
      existing.push(...records.map(record => ({ ...record, resource_type })));
    }
    // Recheck under the lock so a revocation committed since the first check is honored.
    const lockedAccessControlStore = {
      listSubjectRoleGrants: (grantsInput: ListSubjectRoleGrantsInput) =>
        deps.accessControlStore.listSubjectRoleGrantsForUpdate(grantsInput, transaction),
    };
    for (const check of checks) {
      requireManage({
        permissions: await check.permissions(lockedAccessControlStore),
        resource_ids: check.resource_ids,
      });
    }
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
  resource_type: RoleResourceType;
  resource_id: string;
  limit: number;
  page_token: string | undefined;
}): Promise<ListRoleAssignmentsResponse> {
  const { deps, context, resource_type, resource_id } = input;
  const { tenant_id } = context;
  // The caller needs READ on the resource.
  const permissions = await resourcePermissions({
    deps: { ...deps, resourceStore: resourceStoreOf({ resourceStores: deps.resourceStores, resource_type }) },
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

  // Read one page of grants on the resource.
  const { data, pagination } = await deps.accessControlStore.listResourceRoleGrants({
    tenant_id,
    resource_type,
    resource_id,
    limit: input.limit,
    page_token: input.page_token,
  });
  // Skip grants whose role is no longer a supported role.
  const grants = data.flatMap(grant => {
    const role = RoleSchema.safeParse(grant.role);
    return role.success ? [{ ...grant, role: role.data }] : [];
  });
  // Look up display names for the users, teams, and virtual accounts on the page.
  const idsOfType = (subject_type: RoleAssignmentSubject['subject_type']) =>
    subjectIdsOfType({ subjects: grants, subject_type });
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
  // Fall back to the subject id when no name is found, as for the tenant-wide `*`.
  const assignments = grants.map(({ subject_type, subject_id, role, created_at }): ListRoleAssignmentsResponseItem => ({
    subject: {
      subject_type,
      subject_id,
      subject_display_name: displayNames[subject_type].get(subject_id) ?? subject_id,
    },
    role,
    created_at,
  }));
  return { data: assignments, pagination };
}
