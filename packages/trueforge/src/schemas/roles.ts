/** Roles grantable on resources. */
import { z } from '@hono/zod-openapi';
import type { RoleGrantSubject } from '../db/accessControlStore';
import type { PermissionResourceType, ResolvedPermission } from './permissions';

export const RoleSchema = z
  .enum([
    'session-viewer',
    'artifact-viewer',
    'artifact-editor',
    'artifact-manager',
    'agent-access',
    'agent-session-viewer',
    'agent-session-editor',
    'agent-manager',
  ])
  .describe('Role granted to a subject on a resource.')
  .openapi('Role');

export type Role = z.infer<typeof RoleSchema>;

interface RolePermission {
  resource_type: PermissionResourceType;
  actions: readonly ResolvedPermission[];
}

interface RoleDefinition {
  name: Role;
  /** Type of the resource the role is granted on. */
  resource_type: PermissionResourceType;
  permissions: readonly RolePermission[];
}

/** Roles grantable on sessions, artifacts and agents, with the actions each grants per resource type. */
export const ROLES = [
  { name: 'session-viewer', resource_type: 'session', permissions: [{ resource_type: 'session', actions: ['READ'] }] },
  {
    name: 'artifact-viewer',
    resource_type: 'artifact',
    permissions: [{ resource_type: 'artifact', actions: ['READ'] }],
  },
  {
    name: 'artifact-editor',
    resource_type: 'artifact',
    permissions: [{ resource_type: 'artifact', actions: ['READ', 'WRITE'] }],
  },
  {
    name: 'artifact-manager',
    resource_type: 'artifact',
    permissions: [{ resource_type: 'artifact', actions: ['READ', 'WRITE', 'MANAGE'] }],
  },
  {
    name: 'agent-access',
    resource_type: 'agent',
    permissions: [{ resource_type: 'agent', actions: ['READ', 'USE'] }],
  },
  {
    name: 'agent-session-viewer',
    resource_type: 'agent',
    permissions: [
      { resource_type: 'agent', actions: ['READ', 'USE'] },
      { resource_type: 'session', actions: ['READ'] },
    ],
  },
  {
    name: 'agent-session-editor',
    resource_type: 'agent',
    permissions: [
      { resource_type: 'agent', actions: ['READ', 'USE'] },
      // Session write: all the creator has except DELETE.
      { resource_type: 'session', actions: ['READ', 'MANAGE'] },
    ],
  },
  {
    name: 'agent-manager',
    resource_type: 'agent',
    permissions: [{ resource_type: 'agent', actions: ['READ', 'USE', 'MANAGE', 'DELETE'] }],
  },
] as const satisfies readonly RoleDefinition[];

export type RoleResourceType = (typeof ROLES)[number]['resource_type'];

/** Subject types each resource type's roles can be granted to. */
export const ROLE_SUBJECT_TYPES: Record<RoleResourceType, readonly RoleGrantSubject['subject_type'][]> = {
  session: ['user', 'tenant'],
  artifact: ['user', 'team', 'virtual_account', 'tenant'],
  agent: ['user', 'team', 'virtual_account'],
};

/** Most distinct resource ids one role grant read accepts. */
export const ROLE_GRANT_MAX_RESOURCE_IDS = 100;

/** Actions `role` grants on a resource of `resource_type`; none for unknown roles. */
export function roleActions(input: { role: string; resource_type: PermissionResourceType }): ResolvedPermission[] {
  return ROLES.filter(role => role.name === input.role && role.resource_type === input.resource_type).flatMap(role =>
    role.permissions.flatMap((permission): readonly ResolvedPermission[] =>
      permission.resource_type === role.resource_type ? permission.actions : [],
    ),
  );
}

/** Actions an agent role grants on the sessions of the agent it is granted on; none for other roles. */
export function agentRoleSessionActions(role: string): ResolvedPermission[] {
  return ROLES.filter(definition => definition.name === role && definition.resource_type === 'agent').flatMap(
    definition =>
      definition.permissions.flatMap((permission): readonly ResolvedPermission[] =>
        permission.resource_type === 'session' ? permission.actions : [],
      ),
  );
}

/** Agent roles that grant `action` on the sessions of the agent they are granted on. */
export function agentRolesGrantingSessionAction(action: ResolvedPermission): Role[] {
  return ROLES.filter(
    role =>
      role.resource_type === 'agent' &&
      role.permissions.some(
        permission => permission.resource_type === 'session' && permission.actions.some(granted => granted === action),
      ),
  ).map(role => role.name);
}

/** Roles that grant `action` on `resource_type`. */
export function rolesGranting(input: { resource_type: RoleResourceType; action: ResolvedPermission }): Role[] {
  return ROLES.filter(role =>
    roleActions({ role: role.name, resource_type: input.resource_type }).includes(input.action),
  ).map(role => role.name);
}
