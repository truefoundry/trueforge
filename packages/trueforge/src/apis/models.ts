import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { ResolveRequestContext } from '../auth/identity';
import {
  getAllowedModelNamesForTenant,
  getAutoModelRoutingForTenant,
  isModelAllowedForTenant,
  type IConfigurationStore,
} from '../db/configurationStore';
import type { IModelProviderStore, ModelInfo } from '../db/modelProviderStore';
import type { WithTransaction } from '../db/transaction';
import { listAvailableModelsRoute } from '../routes/modelRoutes';
import { describeAutoRouting } from '../runtime/autoModelRouting';
import type { AvailableModel } from '../schemas/modelProvider';

/** GET /models returns the picker fields plus Auto routing support and allowlist status, and omits cost. */
function toAvailableModel({
  model,
  enabledModelNames,
  allowed,
}: {
  model: ModelInfo;
  enabledModelNames: ReadonlySet<string>;
  allowed: boolean;
}): AvailableModel {
  return {
    name: model.name,
    model_id: model.model_id,
    provider: model.provider,
    properties: { ...model.properties, auto_routing: describeAutoRouting({ model, enabledModelNames }) },
    canonical_model: model.canonical_model,
    allowed,
    ...(model.warning === undefined ? {} : { warning: model.warning }),
  };
}

/** Chat slim list (mounted at /api/v1/models) — mirrors GET /api/v1/skills. */
export function createModelsRouter<TTransaction>(deps: {
  resolveModelProviderStore: (c: Context) => IModelProviderStore<TTransaction>;
  configurationStore: IConfigurationStore;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
}) {
  const router = new OpenAPIHono();
  router.openapi(listAvailableModelsRoute, async c => {
    const store = deps.resolveModelProviderStore(c);
    const requestContext = deps.resolveRequestContext(c);
    const [models, autoModelRouting, allowedModelNames] = await Promise.all([
      store.listModels({ tenant_id: requestContext.tenant_id }),
      getAutoModelRoutingForTenant({
        tenant_id: requestContext.tenant_id,
        store: deps.configurationStore,
      }),
      getAllowedModelNamesForTenant({
        tenant_id: requestContext.tenant_id,
        store: deps.configurationStore,
      }),
    ]);
    const enabledModelNames = new Set(autoModelRouting.candidate_models);
    return c.json(
      {
        data: models.map(model =>
          toAvailableModel({
            model,
            enabledModelNames,
            allowed: isModelAllowedForTenant({ name: model.name, allowedModelNames }),
          }),
        ),
      },
      200,
    );
  });
  return router;
}
