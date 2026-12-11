/**
 * Role assignments API (mounted at /api/v1/role-assignments).
 */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import {
  InvalidPageTokenError,
  type ISessionStore,
  type TokenPagination,
} from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import type { Authorizer } from '../auth/authorizer';
import type { RequestContext, ResolveRequestContext } from '../auth/identity';
import type { IAccessControlStore } from '../db/accessControlStore';
import type { IArtifactStore } from '../db/artifactStore';
import type { IUserStore } from '../db/userStore';
import { listRoleAssignmentsRoute } from '../routes/roleAssignmentRoutes';
import { ResourceRoleSchema } from '../schemas/permissions';
import type { RoleAssignment, RoleAssignmentResourceType } from '../schemas/roleAssignment';

export interface RoleAssignmentsRouterDeps<TTransaction> {
  authorizer: Authorizer;
  accessControlStore: IAccessControlStore<TTransaction>;
  artifactStore: IArtifactStore;
  sessionStore: ISessionStore<TTransaction>;
  userStore: IUserStore;
  resolveRequestContext: ResolveRequestContext;
}

/** Subjects granted a role on the resource; 404 unless the caller may read it. */
export async function listResourceAccess<TTransaction>(input: {
  deps: Omit<RoleAssignmentsRouterDeps<TTransaction>, 'resolveRequestContext'>;
  context: RequestContext;
  resource_type: RoleAssignmentResourceType;
  resource_id: string;
  limit: number;
  page_token: string | undefined;
}): Promise<{ data: RoleAssignment[]; pagination: TokenPagination }> {
  const { deps, context, resource_type, resource_id } = input;
  const { tenant_id } = context;
  const permissionsInput = {
    requestContext: context,
    resourceIds: [resource_id],
    accessControlStore: deps.accessControlStore,
  };
  const { permissions } = await deps.authorizer.getPermissions(
    resource_type === 'session'
      ? { ...permissionsInput, resourceType: 'session', store: deps.sessionStore }
      : { ...permissionsInput, resourceType: 'artifact', store: deps.artifactStore },
  );
  // Session owners hold MANAGE/DELETE without READ, so any action counts as access.
  if ((permissions[resource_id] ?? []).length === 0) {
    throw new HTTPException(404, { message: `Resource not found: ${resource_id}` });
  }

  const { data, pagination } = await deps.accessControlStore.listResourceRoleGrants({
    tenant_id,
    resource_type,
    resource_id,
    limit: input.limit,
    page_token: input.page_token,
  });
  const assignments = data.flatMap((grant): RoleAssignment[] => {
    const role = ResourceRoleSchema.safeParse(grant.role);
    if (!role.success) {
      return [];
    }
    const { subject_type, subject_id } = grant;
    return [
      {
        subject: { subject_type, subject_id, subject_display_name: subject_id },
        role: role.data,
        created_at: grant.created_at,
      },
    ];
  });
  const userIds = assignments.flatMap(({ subject }) => (subject.subject_type === 'user' ? [subject.subject_id] : []));
  if (userIds.length > 0) {
    const users = await deps.userStore.getUsersByIds({ context, ids: userIds });
    const displayNames = new Map(users.map(user => [user.id, user.display_name]));
    for (const { subject } of assignments) {
      if (subject.subject_type === 'user') {
        subject.subject_display_name = displayNames.get(subject.subject_id) ?? subject.subject_id;
      }
    }
  }
  return { data: assignments, pagination };
}

export function createRoleAssignmentsRouter<TTransaction>(deps: RoleAssignmentsRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listRoleAssignmentsRoute> = async c => {
    const { resource_type, resource_id, limit, page_token } = c.req.valid('query');
    try {
      const result = await listResourceAccess({
        deps,
        context: deps.resolveRequestContext(c),
        resource_type,
        resource_id,
        limit,
        page_token,
      });
      return c.json(result, 200);
    } catch (error) {
      if (error instanceof InvalidPageTokenError) {
        throw new HTTPException(400, { message: error.message, cause: error });
      }
      throw error;
    }
  };

  const router = new OpenAPIHono();
  router.openapi(listRoleAssignmentsRoute, listHandler);
  return router;
}
