/** Wire schemas for POST /api/internal/list-permissions and resource roles. */
import { z } from '@hono/zod-openapi';

export const PermissionResourceTypeSchema = z
  .enum(['agent', 'schedule', 'session', 'tenant', 'sandbox_environment', 'artifact'])
  .describe('Resource type to evaluate permissions for.')
  .openapi('PermissionResourceType');

export const AgentResourcePermissionSchema = z
  .enum(['USE', 'MANAGE', 'DELETE'])
  .describe('Granted action on an agent.')
  .openapi('AgentResourcePermission');

export const ScheduleResourcePermissionSchema = z
  .enum(['MANAGE', 'DELETE'])
  .describe('Granted action on a schedule.')
  .openapi('ScheduleResourcePermission');

export const SandboxEnvironmentResourcePermissionSchema = z
  .enum(['MANAGE', 'DELETE'])
  .describe('Granted action on a sandbox environment.')
  .openapi('SandboxEnvironmentResourcePermission');

export const SessionResourcePermissionSchema = z
  .enum(['READ', 'MANAGE', 'DELETE'])
  .describe('Granted action on a session.')
  .openapi('SessionResourcePermission');

export const ArtifactResourcePermissionSchema = z
  .enum(['READ', 'WRITE', 'MANAGE', 'DELETE'])
  .describe('Granted action on an artifact.')
  .openapi('ArtifactResourcePermission');

/** Tenant-scoped create actions (keys are entity kinds, e.g. `agent`, `sandbox_environment`). */
export const TenantScopedResourcePermissionSchema = z
  .enum(['CREATE'])
  .describe('Granted create action on a tenant-scoped entity kind.')
  .openapi('TenantScopedResourcePermission');

/** Any permission that may appear in a list-permissions response. */
export const ResourcePermissionSchema = z
  .enum(['READ', 'WRITE', 'USE', 'MANAGE', 'DELETE', 'CREATE'])
  .describe('Granted action on a resource id or tenant entity kind.')
  .openapi('ResourcePermission');

export const ResourceRoleSchema = z
  .enum(['session-viewer', 'artifact-viewer', 'artifact-editor', 'artifact-manager'])
  .describe('Role granted to a subject on a resource.')
  .openapi('ResourceRole');

export const ListPermissionsRequestSchema = z
  .object({
    resource_type: PermissionResourceTypeSchema,
    resource_ids: z.array(z.string().min(1)).max(100).describe('Resource ids of `resource_type` to evaluate.'),
  })
  .openapi('ListPermissionsRequest');

export const ListPermissionsDataSchema = z
  .object({
    type: PermissionResourceTypeSchema,
    permissions: z
      .record(z.string(), z.array(ResourcePermissionSchema))
      .describe('Keyed by resource id for resource types, or by entity kind for `tenant` (e.g. `agent` → `CREATE`).'),
  })
  .openapi('ListPermissionsData');

export const ListPermissionsResponseSchema = z
  .object({
    data: ListPermissionsDataSchema,
  })
  .openapi('ListPermissionsResponse');

export type PermissionResourceType = z.infer<typeof PermissionResourceTypeSchema>;
export type AgentResourcePermission = z.infer<typeof AgentResourcePermissionSchema>;
export type ScheduleResourcePermission = z.infer<typeof ScheduleResourcePermissionSchema>;
export type SandboxEnvironmentResourcePermission = z.infer<typeof SandboxEnvironmentResourcePermissionSchema>;
export type SessionResourcePermission = z.infer<typeof SessionResourcePermissionSchema>;
export type TenantScopedResourcePermission = z.infer<typeof TenantScopedResourcePermissionSchema>;
export type ResourcePermission = z.infer<typeof ResourcePermissionSchema>;
export type ResourceRole = z.infer<typeof ResourceRoleSchema>;
export type ListPermissionsRequest = z.infer<typeof ListPermissionsRequestSchema>;
export type ListPermissionsData = z.infer<typeof ListPermissionsDataSchema>;
export type ListPermissionsResponse = z.infer<typeof ListPermissionsResponseSchema>;

export const AGENT_USE_PERMISSIONS = [AgentResourcePermissionSchema.enum.USE] as const;
export const AGENT_OWNER_PERMISSIONS = AgentResourcePermissionSchema.options;
export const SCHEDULE_OWNER_PERMISSIONS = ScheduleResourcePermissionSchema.options;
export const SANDBOX_ENVIRONMENT_OWNER_PERMISSIONS = SandboxEnvironmentResourcePermissionSchema.options;
export const SESSION_OWNER_PERMISSIONS = SessionResourcePermissionSchema.options;
export const ARTIFACT_OWNER_PERMISSIONS = ArtifactResourcePermissionSchema.options;
export const ROLE_PERMISSIONS = {
  'session-viewer': ['READ'],
  'artifact-viewer': ['READ'],
  'artifact-editor': ['READ', 'WRITE'],
  'artifact-manager': ['READ', 'WRITE', 'MANAGE'],
} as const satisfies Record<ResourceRole, readonly ResourcePermission[]>;
export const TENANT_CREATE_AGENT_PERMISSIONS = [TenantScopedResourcePermissionSchema.enum.CREATE] as const;
export const TENANT_CREATE_SANDBOX_ENVIRONMENT_PERMISSIONS = [
  TenantScopedResourcePermissionSchema.enum.CREATE,
] as const;

/** Response scaffold: every requested id starts with no grants. */
export function emptyPermissionsByResourceId(resourceIds: readonly string[]): Record<string, ResourcePermission[]> {
  return Object.fromEntries(resourceIds.map(id => [id, [] as ResourcePermission[]]));
}

export function listPermissionsData(
  type: PermissionResourceType,
  permissions: Record<string, ResourcePermission[]>,
): ListPermissionsData {
  return { type, permissions };
}
