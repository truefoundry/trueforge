/** Roles grantable on resources. */
import { z } from '@hono/zod-openapi';
import type { PermissionResourceType, ResolvedPermission } from './permissions';

export const RoleSchema = z
  .enum(['session-viewer', 'artifact-viewer', 'artifact-editor', 'artifact-manager'])
  .describe('Role granted to a subject on a resource.')
  .openapi('Role');

export type Role = z.infer<typeof RoleSchema>;

interface RoleDefinition {
  name: ResourceRole;
  resource_type: PermissionResourceType;
  actions: readonly ResolvedPermission[];
}

/** Roles grantable on sessions and artifacts, with the actions each grants on its resource type. */
export const RESOURCE_ROLES = [
  { name: 'session-viewer', resource_type: 'session', actions: ['READ'] },
  { name: 'artifact-viewer', resource_type: 'artifact', actions: ['READ'] },
  { name: 'artifact-editor', resource_type: 'artifact', actions: ['READ', 'WRITE'] },
  { name: 'artifact-manager', resource_type: 'artifact', actions: ['READ', 'WRITE', 'MANAGE'] },
] as const satisfies readonly RoleDefinition[];

export type RoleResourceType = (typeof RESOURCE_ROLES)[number]['resource_type'];

/** Most distinct resource ids one role grant read accepts. */
export const ROLE_GRANT_MAX_RESOURCE_IDS = 100;

/** Actions `role` grants on `resource_type`; none for unknown roles. */
export function roleActions(input: { role: string; resource_type: PermissionResourceType }): ResolvedPermission[] {
  return RESOURCE_ROLES.filter(role => role.name === input.role && role.resource_type === input.resource_type).flatMap(
    (role): readonly ResolvedPermission[] => role.actions,
  );
}
