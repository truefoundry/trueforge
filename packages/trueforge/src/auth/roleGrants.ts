import { HTTPException } from 'hono/http-exception';
import type { IAccessControlStore, RoleGrantSubject } from '../db/accessControlStore';
import type { IArtifactStore } from '../db/artifactStore';
import type { ITeamStore } from '../db/teamStore';
import type { WithTransaction } from '../db/transaction';
import type { IUserStore } from '../db/userStore';
import type { ResolvedPermission } from '../schemas/permissions';
import { RESOURCE_ROLES, type ResourceRole } from '../schemas/roles';
import type { Authorizer } from './authorizer';
import type { RequestContext } from './identity';

export interface RoleGrantDeps<TTransaction> {
  authorizer: Authorizer;
  accessControlStore: IAccessControlStore<TTransaction>;
  artifactStore: IArtifactStore;
  teamStore: ITeamStore;
  userStore: IUserStore;
  withTransaction: WithTransaction<TTransaction>;
}

/** Resource types roles can be granted on through role grant updates. */
type RoleGrantResourceType = 'artifact';

interface RoleResource {
  resource_type: RoleGrantResourceType;
  resource_id: string;
}

export interface RoleGrant {
  subject: RoleGrantSubject;
  role: ResourceRole;
  resource: RoleResource;
}

/** Removes every role `subject_id` holds on `resource_id`. */
export interface RoleRevocation {
  subject_id: string;
  resource_id: string;
}

/** The caller's permissions on resources of `resource_type`. */
export async function resourcePermissions<TTransaction>(input: {
  deps: Pick<RoleGrantDeps<TTransaction>, 'authorizer' | 'accessControlStore' | 'artifactStore' | 'teamStore'>;
  context: RequestContext;
  resource_type: RoleGrantResourceType;
  resource_ids: readonly string[];
}): Promise<Record<string, ResolvedPermission[]>> {
  const { deps } = input;
  const { permissions } = await deps.authorizer.getPermissions({
    requestContext: input.context,
    resourceIds: input.resource_ids,
    accessControlStore: deps.accessControlStore,
    resourceType: input.resource_type,
    store: deps.artifactStore,
    teamStore: deps.teamStore,
  });
  return permissions;
}

/** Map key for one subject on one resource. */
function grantKey(input: { resource_id: string; subject_type: string; subject_id: string }) {
  return JSON.stringify([input.resource_id, input.subject_type, input.subject_id]);
}

/** Map key for one subject on one resource id. */
function revocationKey(input: RoleRevocation) {
  return JSON.stringify([input.resource_id, input.subject_id]);
}

/** Rejects grants with a role foreign to the resource type, a foreign tenant, or two roles for one subject. */
function validateGrants(input: { context: RequestContext; grants: readonly RoleGrant[] }): void {
  const rolesBySubjectResource = new Map<string, string>();
  for (const { subject, role, resource } of input.grants) {
    if (
      !RESOURCE_ROLES.some(
        definition => definition.name === role && definition.resource_type === resource.resource_type,
      )
    ) {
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
  grants: readonly RoleGrant[];
  revocations: readonly RoleRevocation[];
}): Promise<void> {
  const { deps, context, grants, revocations } = input;
  const { tenant_id } = context;
  // Reject malformed grants before any lookup.
  validateGrants({ context, grants });

  const resource_ids = [
    ...new Set([
      ...grants.map(({ resource }) => resource.resource_id),
      ...revocations.map(({ resource_id }) => resource_id),
    ]),
  ];
  // 404 when the resource is not visible to the caller, 403 when it is visible without MANAGE.
  const permissions = await resourcePermissions({ deps, context, resource_type: 'artifact', resource_ids });
  for (const resource_id of resource_ids) {
    const actions = permissions[resource_id] ?? [];
    if (actions.length === 0) {
      throw new HTTPException(404, { message: `Resource not found: ${resource_id}` });
    }
    if (!actions.includes('MANAGE')) {
      throw new HTTPException(403, { message: `You cannot manage access to ${resource_id}.` });
    }
  }

  // Granted users must exist in the tenant.
  const userIds = [
    ...new Set(grants.flatMap(({ subject }) => (subject.subject_type === 'user' ? [subject.subject_id] : []))),
  ];
  if (userIds.length > 0) {
    const knownIds = new Set((await deps.userStore.getUsersByIds({ context, ids: userIds })).map(user => user.id));
    const unknownIds = userIds.filter(id => !knownIds.has(id));
    if (unknownIds.length > 0) {
      throw new HTTPException(422, { message: `Unknown users: ${unknownIds.join(', ')}` });
    }
  }

  // Resource creators already have access, so they cannot be granted a role.
  const creatorIdByArtifactId = await deps.artifactStore.getCreatorIds({
    tenant_id,
    artifact_ids: grants.map(({ resource }) => resource.resource_id),
  });
  if (grants.some(({ subject, resource }) => creatorIdByArtifactId.get(resource.resource_id) === subject.subject_id)) {
    throw new HTTPException(422, { message: 'The resource creator already has access.' });
  }

  // Index the update so existing roles can be checked under lock.
  const revokedKeys = new Set(revocations.map(revocationKey));
  const grantedRoles = new Map(
    grants.map(({ subject, role, resource }) => [grantKey({ ...resource, ...subject }), role]),
  );

  await deps.withTransaction(async transaction => {
    // Reads under the resource locks, so concurrent updates cannot each grant a different role.
    if (grants.length > 0) {
      const existing = await deps.accessControlStore.listSubjectRoleGrantsForUpdate(
        { tenant_id, resource_type: 'artifact', resource_ids, subjects: grants.map(({ subject }) => subject) },
        transaction,
      );
      for (const record of existing) {
        const role = grantedRoles.get(grantKey(record));
        if (role !== undefined && role !== record.role && !revokedKeys.has(revocationKey(record))) {
          throw new HTTPException(409, {
            message: `${record.subject_id} already holds ${record.role} on ${record.resource_id}; revoke it to change the role.`,
          });
        }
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
