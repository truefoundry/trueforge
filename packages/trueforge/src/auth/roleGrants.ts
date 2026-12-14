import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import type { IAccessControlStore, RoleGrantSubject } from '../db/accessControlStore';
import type { IArtifactStore } from '../db/artifactStore';
import type { WithTransaction } from '../db/transaction';
import type { IUserStore } from '../db/userStore';
import {
  RESOURCE_ROLES,
  type ResourcePermission,
  type ResourceRole,
  type RoleResourceType,
} from '../schemas/permissions';
import type { Authorizer } from './authorizer';
import type { RequestContext } from './identity';

export interface RoleGrantDeps<TTransaction> {
  authorizer: Authorizer;
  accessControlStore: IAccessControlStore<TTransaction>;
  artifactStore: IArtifactStore;
  sessionStore: ISessionStore<TTransaction>;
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

const ROLE_RESOURCE_TYPES = [...new Set(RESOURCE_ROLES.map(role => role.resource_type))];

/** The caller's permissions on resources of one role-bearing type. */
export async function resourcePermissions<TTransaction>(input: {
  deps: Pick<RoleGrantDeps<TTransaction>, 'authorizer' | 'accessControlStore' | 'artifactStore' | 'sessionStore'>;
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
      : { ...permissionsInput, resourceType: 'artifact', store: deps.artifactStore },
  );
  return permissions;
}

function resourceKey(resource: RoleResource) {
  return JSON.stringify([resource.resource_type, resource.resource_id]);
}

function grantKey(input: { resource_type: string; resource_id: string; subject_type: string; subject_id: string }) {
  return JSON.stringify([input.resource_type, input.resource_id, input.subject_type, input.subject_id]);
}

function revocationKey(input: RoleRevocation) {
  return JSON.stringify([input.resource_id, input.subject_id]);
}

function validateGrants(input: { context: RequestContext; grants: readonly RoleGrant[] }): void {
  const rolesBySubjectResource = new Map<string, string>();
  for (const { subject, role, resource } of input.grants) {
    if (
      !RESOURCE_ROLES.some(
        definition => definition.name === role && definition.resource_type === resource.resource_type,
      )
    ) {
      throw new HTTPException(422, { message: `Role ${role} cannot be granted on a ${resource.resource_type}.` });
    }
    // Session sharing does not support teams yet.
    const teamAllowed = subject.subject_type === 'team' && resource.resource_type === 'artifact';
    if (subject.subject_type !== 'user' && subject.subject_type !== 'tenant' && !teamAllowed) {
      throw new HTTPException(422, {
        message: `A ${subject.subject_type} cannot be granted a role on a ${resource.resource_type}.`,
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
  validateGrants({ context, grants });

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

  // Revocations carry no resource type, so their ids are checked against every type.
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
  /** Candidates the caller may manage; 404 when none is accessible, 403 when none is manageable. */
  const manageable = (candidates: readonly RoleResource[]): RoleResource[] => {
    const withActions = candidates.map(resource => ({
      resource,
      actions: permissions.get(resourceKey(resource)) ?? [],
    }));
    const allowed = withActions.filter(({ actions }) => actions.includes('MANAGE')).map(({ resource }) => resource);
    if (allowed.length > 0) {
      return allowed;
    }
    const resource_id = candidates[0]?.resource_id ?? '';
    if (withActions.every(({ actions }) => actions.length === 0)) {
      throw new HTTPException(404, { message: `Resource not found: ${resource_id}` });
    }
    throw new HTTPException(403, { message: `You cannot manage access to ${resource_id}.` });
  };
  for (const { resource } of grants) {
    manageable([resource]);
  }
  const deletions = revocations.flatMap(({ subject_id, resource_id }) =>
    manageable(ROLE_RESOURCE_TYPES.map(resource_type => ({ resource_type, resource_id }))).map(resource => ({
      ...resource,
      subject_id,
    })),
  );

  const revokedKeys = new Set(revocations.map(revocationKey));
  const grantedRoles = new Map(
    grants.map(({ subject, role, resource }) => [grantKey({ ...resource, ...subject }), role]),
  );
  const existing = await Promise.all(
    ROLE_RESOURCE_TYPES.map(async resource_type => {
      const granted = grants.filter(({ resource }) => resource.resource_type === resource_type);
      if (granted.length === 0) {
        return [];
      }
      const records = await deps.accessControlStore.listSubjectRoleGrants({
        tenant_id,
        resource_type,
        resource_ids: granted.map(({ resource }) => resource.resource_id),
        subjects: granted.map(({ subject }) => subject),
      });
      return records.map(record => ({ ...record, resource_type }));
    }),
  );
  for (const record of existing.flat()) {
    const role = grantedRoles.get(grantKey(record));
    if (role !== undefined && role !== record.role && !revokedKeys.has(revocationKey(record))) {
      throw new HTTPException(409, {
        message: `${record.subject_id} already holds ${record.role} on ${record.resource_id}; revoke it to change the role.`,
      });
    }
  }

  await deps.withTransaction(async transaction => {
    await deps.accessControlStore.deleteRoleGrants({ tenant_id, revocations: deletions }, transaction);
    await deps.accessControlStore.createRoleGrants(
      { tenant_id, grants: grants.map(({ subject, role, resource }) => ({ ...resource, subject, role })) },
      transaction,
    );
  });
}
