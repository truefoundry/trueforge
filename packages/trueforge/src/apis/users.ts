/** Tenant users API (mounted at /api/v1/users). */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import type { ResolveRequestContext } from '../auth/identity';
import type { IUserStore } from '../db/userStore';
import { listUsersRoute } from '../routes/userRoutes';
import { decodeOffset, offsetPagination } from './offsetPagination';

export interface UsersRouterDeps {
  userStore: IUserStore;
  resolveRequestContext: ResolveRequestContext;
}

export function createUsersRouter(deps: UsersRouterDeps): OpenAPIHono {
  const listUsersHandler: RouteHandler<typeof listUsersRoute> = async c => {
    const { query, limit, page_token: pageToken, ids } = c.req.valid('query');
    const context = deps.resolveRequestContext(c);
    if (ids !== undefined) {
      const users = await deps.userStore.getUsersByIds({ context, ids });
      return c.json({ data: users, pagination: { limit: ids.length } }, 200);
    }
    const offset = decodeOffset(pageToken);
    const { data, total } = await deps.userStore.listUsers({
      context,
      query,
      limit,
      offset,
    });
    return c.json({ data, pagination: offsetPagination({ limit, offset, count: data.length, total }) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listUsersRoute, listUsersHandler);
  return router;
}
