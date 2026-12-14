/** Roles grantable on resources. */
import { z } from '@hono/zod-openapi';
import type { RoleGrantSubject } from '../db/accessControlStore';
import type { PermissionResourceType, ResolvedPermission } from './permissions';

export const RoleSchema = z
  .enum(['session-viewer', 'artifact-viewer', 'artifact-editor', 'artifact-manager'])
  .describe('Role granted to a subject on a resource.')
  .openapi('Role');

export type Role = z.infer<typeof RoleSchema>;

interface RoleDefinition {
  name: Role;
  resource_type: PermissionResourceType;
  actions: readonly ResolvedPermission[];
}

/** Roles grantable on sessions and artifacts, with the actions each grants on its resource type. */
export const ROLES = [
  { name: 'session-viewer', resource_type: 'session', actions: ['READ'] },
  { name: 'artifact-viewer', resource_type: 'artifact', actions: ['READ'] },
  { name: 'artifact-editor', resource_type: 'artifact', actions: ['READ', 'WRITE'] },
  { name: 'artifact-manager', resource_type: 'artifact', actions: ['READ', 'WRITE', 'MANAGE'] },
] as const satisfies readonly RoleDefinition[];

export type RoleResourceType = (typeof ROLES)[number]['resource_type'];

/** Subject types each resource type's roles can be granted to. */
export const ROLE_SUBJECT_TYPES: Record<RoleResourceType, readonly RoleGrantSubject['subject_type'][]> = {
  session: ['user', 'tenant'],
  artifact: ['user', 'team', 'virtual_account', 'tenant'],
};

/** Most distinct resource ids one role grant read accepts. */
export const ROLE_GRANT_MAX_RESOURCE_IDS = 100;

/** Actions `role` grants on `resource_type`; none for unknown roles. */
export function roleActions(input: { role: string; resource_type: PermissionResourceType }): ResolvedPermission[] {
  return ROLES.filter(role => role.name === input.role && role.resource_type === input.resource_type).flatMap(
    (role): readonly ResolvedPermission[] => role.actions,
  );
}

/** Roles that grant `action` on `resource_type`. */
export function rolesGranting(input: { resource_type: RoleResourceType; action: ResolvedPermission }): ResourceRole[] {
  return RESOURCE_ROLES.filter(role =>
    roleActions({ role: role.name, resource_type: input.resource_type }).includes(input.action),
  ).map(role => role.name);
}
