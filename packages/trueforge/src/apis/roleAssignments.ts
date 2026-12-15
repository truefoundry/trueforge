/**
 * Role assignments API (mounted at /api/v1/role-assignments).
 */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { InvalidPageTokenError } from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import type { ResolveRequestContext } from '../auth/identity';
import { listRoleAssignments, updateRoleGrants, type RoleGrantDeps } from '../auth/roleGrants';
import type { IArtifactStore } from '../db/artifactStore';
import { listRoleAssignmentsRoute, updateRoleAssignmentsRoute } from '../routes/roleAssignmentRoutes';

export interface RoleAssignmentsRouterDeps<TTransaction> extends Omit<
  RoleGrantDeps<TTransaction>,
  'getOwnedResourceIds' | 'getResourceCreatorIds'
> {
  artifactStore: IArtifactStore;
  resolveRequestContext: ResolveRequestContext;
}

/** Role assignments are served for artifacts only. */
export function createRoleAssignmentsRouter<TTransaction>(routerDeps: RoleAssignmentsRouterDeps<TTransaction>) {
  const { artifactStore, resolveRequestContext, ...rest } = routerDeps;
  const deps: RoleGrantDeps<TTransaction> = {
    ...rest,
    getOwnedResourceIds: input => artifactStore.getOwnedIds(input),
    getResourceCreatorIds: ({ tenant_id, resource_ids }) =>
      artifactStore.getCreatorIds({ tenant_id, artifact_ids: resource_ids }),
  };

  const listHandler: RouteHandler<typeof listRoleAssignmentsRoute> = async c => {
    const { resource_type, resource_id, limit, page_token } = c.req.valid('query');
    try {
      const result = await listRoleAssignments({
        deps,
        context: resolveRequestContext(c),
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

  const updateHandler: RouteHandler<typeof updateRoleAssignmentsRoute> = async c => {
    const { grant, revoke } = c.req.valid('json');
    await updateRoleGrants({
      deps,
      context: resolveRequestContext(c),
      resource_type: 'artifact',
      grants: grant,
      revocations: revoke,
    });
    return c.json({}, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listRoleAssignmentsRoute, listHandler);
  router.openapi(updateRoleAssignmentsRoute, updateHandler);
  return router;
}
