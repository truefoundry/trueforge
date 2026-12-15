/** Wire schemas for POST /api/internal/list-permissions. */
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
  .enum(['USE', 'MANAGE', 'DELETE'])
  .describe('Granted action on a session.')
  .openapi('SessionResourcePermission');

export const ArtifactResourcePermissionSchema = z
  .enum(['READ', 'WRITE', 'MANAGE'])
  .describe('Granted action on an artifact.')
  .openapi('ArtifactResourcePermission');

/** Tenant-scoped create actions (keys are entity kinds, e.g. `agent`, `sandbox_environment`). */
export const TenantScopedResourcePermissionSchema = z
  .enum(['CREATE'])
  .describe('Granted create action on a tenant-scoped entity kind.')
  .openapi('TenantScopedResourcePermission');

/** Actions the authorizer resolves; the API exposes a per-type subset via `toListPermissionsData`. */
export const ResourcePermissionSchema = z.enum(['READ', 'WRITE', 'USE', 'MANAGE', 'DELETE', 'CREATE']);

export const ListPermissionsRequestSchema = z
  .object({
    resource_type: PermissionResourceTypeSchema,
    resource_ids: z.array(z.string().min(1)).max(100).describe('Resource ids of `resource_type` to evaluate.'),
  })
  .openapi('ListPermissionsRequest');

const PERMISSIONS_BY_ID_DESCRIPTION = 'Granted actions keyed by resource id.';

export const ListPermissionsDataSchema = z
  .discriminatedUnion('type', [
    z
      .object({
        type: z.literal(PermissionResourceTypeSchema.enum.agent),
        permissions: z
          .record(z.string(), z.array(AgentResourcePermissionSchema))
          .describe(PERMISSIONS_BY_ID_DESCRIPTION),
      })
      .openapi('AgentListPermissionsData'),
    z
      .object({
        type: z.literal(PermissionResourceTypeSchema.enum.schedule),
        permissions: z
          .record(z.string(), z.array(ScheduleResourcePermissionSchema))
          .describe(PERMISSIONS_BY_ID_DESCRIPTION),
      })
      .openapi('ScheduleListPermissionsData'),
    z
      .object({
        type: z.literal(PermissionResourceTypeSchema.enum.session),
        permissions: z
          .record(z.string(), z.array(SessionResourcePermissionSchema))
          .describe(PERMISSIONS_BY_ID_DESCRIPTION),
      })
      .openapi('SessionListPermissionsData'),
    z
      .object({
        type: z.literal(PermissionResourceTypeSchema.enum.tenant),
        permissions: z
          .record(z.string(), z.array(TenantScopedResourcePermissionSchema))
          .describe('Granted actions keyed by entity kind (e.g. `agent` → `CREATE`).'),
      })
      .openapi('TenantListPermissionsData'),
    z
      .object({
        type: z.literal(PermissionResourceTypeSchema.enum.sandbox_environment),
        permissions: z
          .record(z.string(), z.array(SandboxEnvironmentResourcePermissionSchema))
          .describe(PERMISSIONS_BY_ID_DESCRIPTION),
      })
      .openapi('SandboxEnvironmentListPermissionsData'),
    z
      .object({
        type: z.literal(PermissionResourceTypeSchema.enum.artifact),
        permissions: z
          .record(z.string(), z.array(ArtifactResourcePermissionSchema))
          .describe(PERMISSIONS_BY_ID_DESCRIPTION),
      })
      .openapi('ArtifactListPermissionsData'),
  ])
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
export type ListPermissionsRequest = z.infer<typeof ListPermissionsRequestSchema>;
export type ListPermissionsData = z.infer<typeof ListPermissionsDataSchema>;
export type ListPermissionsResponse = z.infer<typeof ListPermissionsResponseSchema>;

/** Resolved actions keyed by resource id, or by entity kind for `tenant`. */
export interface ResolvedPermissions {
  type: PermissionResourceType;
  permissions: Record<string, ResourcePermission[]>;
}

export const AGENT_USE_PERMISSIONS = [AgentResourcePermissionSchema.enum.USE] as const;
export const AGENT_OWNER_PERMISSIONS = AgentResourcePermissionSchema.options;
export const SCHEDULE_OWNER_PERMISSIONS = ScheduleResourcePermissionSchema.options;
export const SANDBOX_ENVIRONMENT_OWNER_PERMISSIONS = SandboxEnvironmentResourcePermissionSchema.options;
export const SESSION_OWNER_PERMISSIONS = ['READ', 'MANAGE', 'DELETE'] as const satisfies readonly ResourcePermission[];
export const ARTIFACT_OWNER_PERMISSIONS = ArtifactResourcePermissionSchema.options;
export const TENANT_CREATE_AGENT_PERMISSIONS = [TenantScopedResourcePermissionSchema.enum.CREATE] as const;
export const TENANT_CREATE_SANDBOX_ENVIRONMENT_PERMISSIONS = [
  TenantScopedResourcePermissionSchema.enum.CREATE,
] as const;

/** Response scaffold: every requested id starts with no grants. */
export function emptyPermissionsByResourceId(resourceIds: readonly string[]): Record<string, ResourcePermission[]> {
  return Object.fromEntries(resourceIds.map(id => [id, [] as ResourcePermission[]]));
}

export function resolvedPermissions(
  type: PermissionResourceType,
  permissions: Record<string, ResourcePermission[]>,
): ResolvedPermissions {
  return { type, permissions };
}

/** Keeps the API actions of one type whose resolved action (`resolved_as`, default itself) was granted. */
function exposedActions<TAction extends ResourcePermission>(input: {
  permissions: Record<string, ResourcePermission[]>;
  actions: readonly TAction[];
  resolved_as?: Partial<Record<TAction, ResourcePermission>>;
}): Record<string, TAction[]> {
  return Object.fromEntries(
    Object.entries(input.permissions).map(([id, granted]) => [
      id,
      input.actions.filter(action => granted.includes(input.resolved_as?.[action] ?? action)),
    ]),
  );
}

/** Maps resolved actions to the per-type actions the API exposes; sessions report READ as USE. */
export function toListPermissionsData(data: ResolvedPermissions): ListPermissionsData {
  const { permissions } = data;
  switch (data.type) {
    case 'agent':
      return {
        type: data.type,
        permissions: exposedActions({ permissions, actions: AgentResourcePermissionSchema.options }),
      };
    case 'schedule':
      return {
        type: data.type,
        permissions: exposedActions({ permissions, actions: ScheduleResourcePermissionSchema.options }),
      };
    case 'session':
      return {
        type: data.type,
        permissions: exposedActions({
          permissions,
          actions: SessionResourcePermissionSchema.options,
          resolved_as: { USE: 'READ' },
        }),
      };
    case 'tenant':
      return {
        type: data.type,
        permissions: exposedActions({ permissions, actions: TenantScopedResourcePermissionSchema.options }),
      };
    case 'sandbox_environment':
      return {
        type: data.type,
        permissions: exposedActions({ permissions, actions: SandboxEnvironmentResourcePermissionSchema.options }),
      };
    case 'artifact':
      return {
        type: data.type,
        permissions: exposedActions({ permissions, actions: ArtifactResourcePermissionSchema.options }),
      };
  }
}
