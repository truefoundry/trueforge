/** Wire schemas for POST /api/internal/list-permissions. */
import { z } from '@hono/zod-openapi';
import { ROLE_GRANT_MAX_RESOURCE_IDS } from './roles';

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

/** Reported actions for resource types other than `session` and `artifact`. */
export const ResourcePermissionSchema = z
  .enum(['USE', 'MANAGE', 'DELETE', 'CREATE'])
  .describe('Granted action on a resource id or tenant entity kind.')
  .openapi('ResourcePermission');

/** Actions the authorizer resolves; session and artifact actions are mapped by `toListPermissionsData`. */
export const ResolvedPermissionSchema = z.enum(['READ', 'WRITE', 'USE', 'MANAGE', 'DELETE', 'CREATE']);

export const ListPermissionsResourcesSchema = z
  .object({
    resource_type: PermissionResourceTypeSchema,
    resource_ids: z
      .array(z.string().min(1))
      .max(ROLE_GRANT_MAX_RESOURCE_IDS)
      .describe('Resource ids of `resource_type` to evaluate.'),
  })
  .openapi('ListPermissionsResources');

export const ListPermissionsRequestSchema = z
  .object({
    resources: z
      .array(ListPermissionsResourcesSchema)
      .min(1)
      .max(PermissionResourceTypeSchema.options.length)
      .describe('Resources to evaluate, grouped by resource type.'),
  })
  .openapi('ListPermissionsRequest');

const PERMISSIONS_BY_ID_DESCRIPTION = 'Granted actions keyed by resource id.';

/** One single-literal member per type so generated SDKs can discriminate on `type`. */
function resourceListPermissionsDataSchema<TType extends Exclude<PermissionResourceType, 'session' | 'artifact'>>({
  type,
  name,
  description = PERMISSIONS_BY_ID_DESCRIPTION,
}: {
  type: TType;
  name: string;
  description?: string;
}) {
  return z
    .object({
      type: z.literal(type),
      permissions: z.record(z.string(), z.array(ResourcePermissionSchema)).describe(description),
    })
    .openapi(name);
}

export const ListPermissionsDataSchema = z
  .discriminatedUnion('type', [
    resourceListPermissionsDataSchema({ type: 'agent', name: 'AgentListPermissionsData' }),
    resourceListPermissionsDataSchema({ type: 'schedule', name: 'ScheduleListPermissionsData' }),
    resourceListPermissionsDataSchema({
      type: 'tenant',
      name: 'TenantListPermissionsData',
      description: 'Granted actions keyed by entity kind (e.g. `agent` → `CREATE`).',
    }),
    resourceListPermissionsDataSchema({
      type: 'sandbox_environment',
      name: 'SandboxEnvironmentListPermissionsData',
    }),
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
    data: z.array(ListPermissionsDataSchema),
  })
  .openapi('ListPermissionsResponse');

export type PermissionResourceType = z.infer<typeof PermissionResourceTypeSchema>;
export type AgentResourcePermission = z.infer<typeof AgentResourcePermissionSchema>;
export type ScheduleResourcePermission = z.infer<typeof ScheduleResourcePermissionSchema>;
export type SandboxEnvironmentResourcePermission = z.infer<typeof SandboxEnvironmentResourcePermissionSchema>;
export type SessionResourcePermission = z.infer<typeof SessionResourcePermissionSchema>;
export type ArtifactResourcePermission = z.infer<typeof ArtifactResourcePermissionSchema>;
export type TenantScopedResourcePermission = z.infer<typeof TenantScopedResourcePermissionSchema>;
export type ResourcePermission = z.infer<typeof ResourcePermissionSchema>;
export type ResolvedPermission = z.infer<typeof ResolvedPermissionSchema>;
export type ListPermissionsResources = z.infer<typeof ListPermissionsResourcesSchema>;
export type ListPermissionsRequest = z.infer<typeof ListPermissionsRequestSchema>;
export type ListPermissionsData = z.infer<typeof ListPermissionsDataSchema>;
export type ListPermissionsResponse = z.infer<typeof ListPermissionsResponseSchema>;

/** Resolved actions keyed by resource id, or by entity kind for `tenant`. */
export interface ResolvedPermissions {
  type: PermissionResourceType;
  permissions: Record<string, ResolvedPermission[]>;
}

export const AGENT_USE_PERMISSIONS = [AgentResourcePermissionSchema.enum.USE] as const;
export const AGENT_OWNER_PERMISSIONS = AgentResourcePermissionSchema.options;
export const SCHEDULE_OWNER_PERMISSIONS = ScheduleResourcePermissionSchema.options;
export const SANDBOX_ENVIRONMENT_OWNER_PERMISSIONS = SandboxEnvironmentResourcePermissionSchema.options;
export const SESSION_OWNER_PERMISSIONS = ['READ', 'MANAGE', 'DELETE'] as const satisfies readonly ResolvedPermission[];
export const ARTIFACT_OWNER_PERMISSIONS = ArtifactResourcePermissionSchema.options;
export const TENANT_CREATE_AGENT_PERMISSIONS = [TenantScopedResourcePermissionSchema.enum.CREATE] as const;
export const TENANT_CREATE_SANDBOX_ENVIRONMENT_PERMISSIONS = [
  TenantScopedResourcePermissionSchema.enum.CREATE,
] as const;

/** Response scaffold: every requested id starts with no grants. */
export function emptyPermissionsByResourceId(resourceIds: readonly string[]): Record<string, ResolvedPermission[]> {
  return Object.fromEntries(resourceIds.map(id => [id, [] as ResolvedPermission[]]));
}

export function resolvedPermissions(
  type: PermissionResourceType,
  permissions: Record<string, ResolvedPermission[]>,
): ResolvedPermissions {
  return { type, permissions };
}

/** Keeps the API actions of one type whose resolved action (`resolved_as`, default itself) was granted. */
function exposedActions<TAction extends ResolvedPermission>(input: {
  permissions: Record<string, ResolvedPermission[]>;
  actions: readonly TAction[];
  resolved_as?: Partial<Record<TAction, ResolvedPermission>>;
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
    case 'session':
      return {
        type: data.type,
        permissions: exposedActions({
          permissions,
          actions: SessionResourcePermissionSchema.options,
          resolved_as: { USE: 'READ' },
        }),
      };
    case 'artifact':
      return {
        type: data.type,
        permissions: exposedActions({ permissions, actions: ArtifactResourcePermissionSchema.options }),
      };
    default:
      return {
        type: data.type,
        permissions: exposedActions({ permissions, actions: ResourcePermissionSchema.options }),
      };
  }
}
