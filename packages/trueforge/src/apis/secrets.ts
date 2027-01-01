/** Secrets API (mounted at /api/v1/secrets). */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import type { ResolveRequestContext } from '../auth/identity';
import type { ISecretStore } from '../db/secretStore';
import { listSecretsRoute } from '../routes/secretRoutes';
import { decodeOffset, offsetPagination } from './offsetPagination';

export interface SecretsRouterDeps {
  secretStore: ISecretStore;
  resolveRequestContext: ResolveRequestContext;
}

export function createSecretsRouter(deps: SecretsRouterDeps): OpenAPIHono {
  const listSecretsHandler: RouteHandler<typeof listSecretsRoute> = async c => {
    const { query, limit, page_token: pageToken } = c.req.valid('query');
    const offset = decodeOffset(pageToken);
    const page = await deps.secretStore.listSecrets({
      context: deps.resolveRequestContext(c),
      query,
      limit,
      offset,
    });
    if (page === undefined) {
      return c.json({ error: { message: 'Listing secrets is not supported in this deployment' } }, 501);
    }
    const { data, total } = page;
    return c.json({ data, pagination: offsetPagination({ limit, offset, count: data.length, total }) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listSecretsRoute, listSecretsHandler);
  return router;
}
