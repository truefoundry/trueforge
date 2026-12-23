import type { GetOwnedIdsInput } from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import type { IAccessControlStore, ListSubjectRoleGrantsInput } from '../db/accessControlStore';
import type { IAgentStore } from '../db/agentStore';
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
import type { AgentPermissionsStore, Authorizer } from './authorizer';
import type { RequestContext } from './identity';

export interface RoleGrantDeps<TTransaction> {
  authorizer: Authorizer;
  accessControlStore: IAccessControlStore<TTransaction>;
  /** Roles can be assigned only on resource types with a store here. */
  resourceStores: RoleResourceStores;
  teamStore: ITeamStore;
  userStore: IUserStore;
  virtualAccountStore: IVirtualAccountStore;
  withTransaction: WithTransaction<TTransaction>;
}

export interface RoleResourceStores {
  session?: IResourceOwnershipStore;
  artifact?: IResourceOwnershipStore;
  /** The authorizer reads agents through the full agent store. */
  agent?: IAgentStore;
}

/** A resource type with its store; the authorizer needs the agent store for agents. */
type RoleResourceTarget =
  | { resource_type: 'agent'; store: AgentPermissionsStore }
  | { resource_type: 'session' | 'artifact'; store: Pick<IResourceOwnershipStore, 'getOwnedIds'> };

/** A role assignment resource of any role resource type. */
interface RoleResource extends Omit<RoleAssignmentResource, 'resource_type'> {
  resource_type: RoleResourceType;
}

/** A requested grant on a resource of any role resource type. */
export interface RoleGrant extends Omit<UpdateRoleAssignmentsRequestGrant, 'resource'> {
  resource: RoleResource;
}

const ROLE_RESOURCE_TYPES = [...new Set(ROLES.map(role => role.resource_type))];

/** The store of `resource_type`, undefined when roles cannot be assigned on it. */
function resourceTargetOf(input: {
  resourceStores: RoleResourceStores;
  resource_type: RoleResourceType;
}): (RoleResourceTarget & { store: IResourceOwnershipStore }) | undefined {
  const { resourceStores, resource_type } = input;
  if (resource_type === 'agent') {
    const store = resourceStores.agent;
    return store === undefined ? undefined : { resource_type, store };
  }
  const store = resourceStores[resource_type];
  return store === undefined ? undefined : { resource_type, store };
}

/** The store of `resource_type`; 422 when roles cannot be assigned on it. */
function requireResourceTarget(input: {
  resourceStores: RoleResourceStores;
  resource_type: RoleResourceType;
}): RoleResourceTarget & { store: IResourceOwnershipStore } {
  const target = resourceTargetOf(input);
  if (target === undefined) {
    throw new HTTPException(422, {
      message: `Role assignments are not supported on resource type ${input.resource_type}.`,
    });
  }
  return target;
}

/** The caller's permissions on resources of `resource_type`. */
export async function resourcePermissions(input: {
  deps: {
    authorizer: Authorizer;
    accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants'>;
    teamStore: Pick<ITeamStore, 'getCallerTeamIds'>;
  };
  context: RequestContext;
  target: RoleResourceTarget;
  resource_ids: readonly string[];
}): Promise<Record<string, ResolvedPermission[]>> {
  const { deps, target } = input;
  const base = {
    requestContext: input.context,
    resourceIds: input.resource_ids,
    accessControlStore: deps.accessControlStore,
    teamStore: deps.teamStore,
  };
  const { permissions } = await deps.authorizer.getPermissions(
    target.resource_type === 'agent'
      ? { ...base, resourceType: target.resource_type, store: target.store }
      : { ...base, resourceType: target.resource_type, store: target.store },
  );
  return permissions;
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

/** Rejects grants on an unsupported resource type, with a role or subject type foreign to the resource type, or a foreign tenant. */
function validateGrants(input: {
  context: RequestContext;
  resourceStores: RoleResourceStores;
  grants: readonly RoleGrant[];
}): void {
  for (const { subject, role, resource } of input.grants) {
    requireResourceTarget({ resourceStores: input.resourceStores, resource_type: resource.resource_type });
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
    if (subject.subject_type === 'tenant' && subject.subject_id !== input.context.tenant_id) {
      throw new HTTPException(422, { message: 'A tenant subject must be your own tenant.' });
    }
  }
}

/**
 * Revokes then grants roles atomically; the caller must hold MANAGE on every resource touched.
 * A revocation removes every role the subject holds on the resource.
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
  validateGrants({ context, resourceStores: deps.resourceStores, grants });

  // Revocations carry no resource type, so each store is asked which revoked ids it holds; an id held by
  // several types needs MANAGE on each. The same per-type lookup returns the granted resources' creators.
  const revokedIds = [...new Set(revocations.map(({ resource_id }) => resource_id))];
  const targets = (
    await Promise.all(
      ROLE_RESOURCE_TYPES.map(async resource_type => {
        const target = resourceTargetOf({ resourceStores: deps.resourceStores, resource_type });
        const grantedIds = grants.flatMap(({ resource }) =>
          resource.resource_type === resource_type ? [resource.resource_id] : [],
        );
        const lookupIds = [...new Set([...grantedIds, ...revokedIds])];
        if (target === undefined || lookupIds.length === 0) {
          return [];
        }
        const creatorIds = await target.store.getCreatorIds({ tenant_id, resource_ids: lookupIds });
        const resource_ids = [...new Set([...grantedIds, ...revokedIds.filter(id => creatorIds.has(id))])];
        return resource_ids.length === 0 ? [] : [{ resource_type, target, resource_ids, creatorIds }];
      }),
    )
  ).flat();
  const targetIds = new Set(targets.flatMap(({ resource_ids }) => resource_ids));
  const missingId = revokedIds.find(id => !targetIds.has(id));
  if (missingId !== undefined) {
    throw new HTTPException(404, { message: `Resource not found: ${missingId}` });
  }

  // The authorizer cannot tell a missing resource from one the caller may use, so existence is checked here.
  for (const { resource_ids, creatorIds } of targets) {
    const missingGrantedId = resource_ids.find(id => !creatorIds.has(id));
    if (missingGrantedId !== undefined) {
      throw new HTTPException(404, { message: `Resource not found: ${missingGrantedId}` });
    }
  }

  // Ownership and team membership are read once; only role grants are re-read under the lock.
  let callerTeamIds: Promise<string[]> | undefined;
  const teamStore = {
    getCallerTeamIds: (teamInput: { context: RequestContext }) =>
      (callerTeamIds ??= deps.teamStore.getCallerTeamIds(teamInput)),
  };
  const checks = targets.map(({ target, resource_ids }) => {
    // Read once, so the recheck under the lock makes no store call inside the transaction.
    let ownedIds: Promise<readonly string[]> | undefined;
    const store = {
      getOwnedIds: (ownedInput: GetOwnedIdsInput) => (ownedIds ??= target.store.getOwnedIds(ownedInput)),
    };
    const checkedTarget: RoleResourceTarget =
      target.resource_type === 'agent' ? target : { resource_type: target.resource_type, store };
    return {
      resource_ids,
      // Agent permissions do not come from role grants yet and resolve through a remote call, which must
      // not run inside the transaction. Recheck them under the lock once they resolve from role grants locally.
      recheckUnderLock: target.resource_type !== 'agent',
      permissions: (accessControlStore: Pick<IAccessControlStore, 'listSubjectRoleGrants'>) =>
        resourcePermissions({
          deps: { authorizer: deps.authorizer, accessControlStore, teamStore },
          context,
          target: checkedTarget,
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
  const creatorIdsByType = new Map(targets.map(({ resource_type, creatorIds }) => [resource_type, creatorIds]));
  if (
    grants.some(
      ({ subject, resource }) =>
        creatorIdsByType.get(resource.resource_type)?.get(resource.resource_id) === subject.subject_id,
    )
  ) {
    throw new HTTPException(422, { message: 'The resource creator already has access.' });
  }

  await deps.withTransaction(async transaction => {
    // Locks every touched resource, even for revoke-only updates, so a revoke cannot miss a concurrent grant.
    // Types are locked one after another in a fixed order so overlapping updates cannot deadlock.
    for (const { resource_type, resource_ids } of targets) {
      await deps.accessControlStore.listSubjectRoleGrantsForUpdate(
        { tenant_id, resource_type, resource_ids, subjects: [] },
        transaction,
      );
    }
    // Recheck under the lock so a revocation committed since the first check is honored.
    const lockedAccessControlStore = {
      listSubjectRoleGrants: (grantsInput: ListSubjectRoleGrantsInput) =>
        deps.accessControlStore.listSubjectRoleGrantsForUpdate(grantsInput, transaction),
    };
    for (const check of checks.filter(({ recheckUnderLock }) => recheckUnderLock)) {
      requireManage({
        permissions: await check.permissions(lockedAccessControlStore),
        resource_ids: check.resource_ids,
      });
    }
    // Apply revocations before grants so a revoke and grant of one subject replaces its roles.
    await deps.accessControlStore.deleteRoleGrants({ tenant_id, revocations }, transaction);
    await deps.accessControlStore.createRoleGrants(
      { tenant_id, grants: grants.map(({ subject, role, resource }) => ({ ...resource, subject, role })) },
      transaction,
    );
  });
}

/**
 * Subjects granted a role on the resource. Needs READ (USE on an agent, which has no READ action);
 * 404 without access, 403 without it.
 */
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
  const target = requireResourceTarget({ resourceStores: deps.resourceStores, resource_type });
  const creatorIds = await target.store.getCreatorIds({ tenant_id, resource_ids: [resource_id] });
  if (!creatorIds.has(resource_id)) {
    throw new HTTPException(404, { message: `Resource not found: ${resource_id}` });
  }
  const permissions = await resourcePermissions({ deps, context, target, resource_ids: [resource_id] });
  const actions = permissions[resource_id] ?? [];
  if (actions.length === 0) {
    throw new HTTPException(404, { message: `Resource not found: ${resource_id}` });
  }
  if (!actions.includes(resource_type === 'agent' ? 'USE' : 'READ')) {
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
