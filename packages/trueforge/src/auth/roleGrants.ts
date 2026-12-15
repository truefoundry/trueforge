import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import type { IAccessControlStore, RoleGrantSubject } from '../db/accessControlStore';
import type { IArtifactStore } from '../db/artifactStore';
import type { ITeamStore } from '../db/teamStore';
import type { WithTransaction } from '../db/transaction';
import type { IUserStore } from '../db/userStore';
import type { ResourcePermission } from '../schemas/permissions';
import { RESOURCE_ROLES, type ResourceRole, type RoleResourceType } from '../schemas/roles';
import type { Authorizer } from './authorizer';
import type { RequestContext } from './identity';

export interface RoleGrantDeps<TTransaction> {
  authorizer: Authorizer;
  accessControlStore: IAccessControlStore<TTransaction>;
  artifactStore: IArtifactStore;
  sessionStore: ISessionStore<TTransaction>;
  teamStore: ITeamStore;
  userStore: IUserStore;
  withTransaction: WithTransaction<TTransaction>;
}

interface RoleResource {
  resource_type: RoleResourceType;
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

export const SESSION_CREATOR_HAS_ACCESS_MESSAGE = 'The session creator already has access.';

const ROLE_RESOURCE_TYPES = [...new Set(RESOURCE_ROLES.map(role => role.resource_type))];

/** The caller's permissions on resources of one role-bearing type. */
export async function resourcePermissions<TTransaction>(input: {
  deps: Pick<
    RoleGrantDeps<TTransaction>,
    'authorizer' | 'accessControlStore' | 'artifactStore' | 'sessionStore' | 'teamStore'
  >;
  context: RequestContext;
  resource_type: RoleResourceType;
  resource_ids: readonly string[];
}): Promise<Record<string, ResourcePermission[]>> {
  const { deps } = input;
  const permissionsInput = {
    requestContext: input.context,
    resourceIds: input.resource_ids,
    accessControlStore: deps.accessControlStore,
  };
  const { permissions } = await deps.authorizer.getPermissions(
    input.resource_type === 'session'
      ? { ...permissionsInput, resourceType: 'session', store: deps.sessionStore }
      : { ...permissionsInput, resourceType: 'artifact', store: deps.artifactStore, teamStore: deps.teamStore },
  );
  return permissions;
}

/** Map key for one resource of one type. */
function resourceKey(resource: RoleResource) {
  return JSON.stringify([resource.resource_type, resource.resource_id]);
}

/** Map key for one subject on one resource. */
function grantKey(input: { resource_type: string; resource_id: string; subject_type: string; subject_id: string }) {
  return JSON.stringify([input.resource_type, input.resource_id, input.subject_type, input.subject_id]);
}

/** Map key for one subject on one resource id, ignoring the resource type. */
function revocationKey(input: RoleRevocation) {
  return JSON.stringify([input.resource_id, input.subject_id]);
}

/** Rejects grants with a role foreign to the resource type, an unsupported subject, or two roles for one subject. */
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
    // Session sharing does not support teams or virtual accounts yet.
    // TODO: drop once sessions support team sharing.
    if (resource.resource_type === 'session' && subject.subject_type !== 'user' && subject.subject_type !== 'tenant') {
      throw new HTTPException(422, {
        message: `A ${subject.subject_type} cannot be granted a role on resource type ${resource.resource_type}.`,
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

  // Load the caller's permissions; revocation ids carry no type, so each is looked up as every type.
  const permissions = new Map<string, ResourcePermission[]>();
  await Promise.all(
    ROLE_RESOURCE_TYPES.map(async resource_type => {
      const resource_ids = [
        ...new Set([
          ...grants.flatMap(({ resource }) => (resource.resource_type === resource_type ? [resource.resource_id] : [])),
          ...revocations.map(revocation => revocation.resource_id),
        ]),
      ];
      if (resource_ids.length === 0) {
        return;
      }
      const byId = await resourcePermissions({ deps, context, resource_type, resource_ids });
      for (const [resource_id, actions] of Object.entries(byId)) {
        permissions.set(resourceKey({ resource_type, resource_id }), actions);
      }
    }),
  );
  /** 404 when the id is visible as none of the types, 403 when any visible one lacks MANAGE. */
  const requireManage = (input: { resource_id: string; resource_types: readonly RoleResourceType[] }): void => {
    const visible = input.resource_types
      .map(resource_type => permissions.get(resourceKey({ resource_type, resource_id: input.resource_id })) ?? [])
      .filter(actions => actions.length > 0);
    if (visible.length === 0) {
      throw new HTTPException(404, { message: `Resource not found: ${input.resource_id}` });
    }
    if (!visible.every(actions => actions.includes('MANAGE'))) {
      throw new HTTPException(403, { message: `You cannot manage access to ${input.resource_id}.` });
    }
  };
  // Grants need MANAGE on their resource; revocations on every type their id resolves to.
  for (const { resource } of grants) {
    requireManage({ resource_id: resource.resource_id, resource_types: [resource.resource_type] });
  }
  for (const { resource_id } of revocations) {
    requireManage({ resource_id, resource_types: ROLE_RESOURCE_TYPES });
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

  // Artifact creators already have access, so they cannot be granted a role.
  const artifactIds = [
    ...new Set(grants.flatMap(({ resource }) => (resource.resource_type === 'artifact' ? [resource.resource_id] : []))),
  ];
  const creatorIdByArtifactId = await deps.artifactStore.getCreatorIds({ tenant_id, artifact_ids: artifactIds });
  if (
    grants.some(
      ({ subject, resource }) =>
        resource.resource_type === 'artifact' && creatorIdByArtifactId.get(resource.resource_id) === subject.subject_id,
    )
  ) {
    throw new HTTPException(422, { message: 'The artifact creator already has access.' });
  }

  // Session creators already have access, so they cannot be granted a role.
  const sessionIdsByUserId = new Map<string, string[]>();
  for (const { subject, resource } of grants) {
    if (resource.resource_type === 'session' && subject.subject_type === 'user') {
      sessionIdsByUserId.set(subject.subject_id, [
        ...(sessionIdsByUserId.get(subject.subject_id) ?? []),
        resource.resource_id,
      ]);
    }
  }
  const ownedSessionIds = await Promise.all(
    [...sessionIdsByUserId].map(([subject_id, ids]) => deps.sessionStore.getOwnedIds({ tenant_id, ids, subject_id })),
  );
  if (ownedSessionIds.some(ids => ids.length > 0)) {
    throw new HTTPException(422, { message: SESSION_CREATOR_HAS_ACCESS_MESSAGE });
  }

  // Index the update so existing roles can be checked under lock.
  const revokedKeys = new Set(revocations.map(revocationKey));
  const grantedRoles = new Map(
    grants.map(({ subject, role, resource }) => [grantKey({ ...resource, ...subject }), role]),
  );
  const lockedIds = [
    ...new Set([
      ...grants.map(({ resource }) => resource.resource_id),
      ...revocations.map(({ resource_id }) => resource_id),
    ]),
  ];

  await deps.withTransaction(async transaction => {
    // Reads under the resource locks, so concurrent updates cannot each grant a different role.
    for (const resource_type of ROLE_RESOURCE_TYPES) {
      const granted = grants.filter(({ resource }) => resource.resource_type === resource_type);
      if (granted.length === 0) {
        continue;
      }
      const existing = await deps.accessControlStore.listSubjectRoleGrantsForUpdate(
        { tenant_id, resource_type, resource_ids: lockedIds, subjects: granted.map(({ subject }) => subject) },
        transaction,
      );
      for (const record of existing) {
        const role = grantedRoles.get(grantKey({ ...record, resource_type }));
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
