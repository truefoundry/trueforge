import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import type { ResolveRequestContext } from '../auth/identity';
import type { IDecisionModelStore } from '../db/decisionModelStore';
import { getDecisionModelRoute, putDecisionModelRoute } from '../routes/decisionModelRoutes';
import type { DecisionModelManifest } from '../schemas/decisionModel';
import { MissingStoredSecretError, resolveStoredSecretValue, toRedactedSecretValue } from '../utils/secretRedaction';

export interface DecisionModelsRouterDeps {
  decisionModelStore: IDecisionModelStore;
  resolveRequestContext: ResolveRequestContext;
}

function redactDecisionModel(manifest: DecisionModelManifest): DecisionModelManifest {
  return {
    ...manifest,
    auth: { api_key: toRedactedSecretValue(manifest.auth.api_key) },
  };
}

export function createDecisionModelsRouter(deps: DecisionModelsRouterDeps) {
  const getHandler: RouteHandler<typeof getDecisionModelRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const record = await deps.decisionModelStore.getDecisionModel(requestContext.tenant_id);
    if (!record) {
      return c.json({ error: { message: 'No decision model configured' } }, 404);
    }
    return c.json({ data: redactDecisionModel(record.manifest) }, 200);
  };

  const putHandler: RouteHandler<typeof putDecisionModelRoute> = async c => {
    const store = deps.decisionModelStore;
    const incoming: DecisionModelManifest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    try {
      const existing = await store.getDecisionModel(requestContext.tenant_id);
      const manifest: DecisionModelManifest = {
        ...incoming,
        auth: {
          api_key: resolveStoredSecretValue({
            incoming: incoming.auth.api_key,
            existing: existing?.manifest.auth.api_key,
          }),
        },
      };
      const record = await store.upsertDecisionModel({ tenant_id: requestContext.tenant_id, manifest });
      return c.json({ data: redactDecisionModel(record.manifest) }, 200);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'API key is required', cause: error });
      }
      throw error;
    }
  };

  const router = new OpenAPIHono();
  router.openapi(getDecisionModelRoute, getHandler);
  router.openapi(putDecisionModelRoute, putHandler);
  return router;
}
