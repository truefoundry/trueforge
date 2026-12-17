import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { SUPPORTED_REASONING_EFFORTS } from '@truefoundry/trueforge-core/core';
import type { Context } from 'hono';
import type { ResolveRequestContext } from '../auth/identity';
import type { DecisionModelCatalog } from '../catalog/DecisionModelCatalog';
import type { McpCatalog } from '../catalog/McpCatalog';
import type { MemoryCatalog } from '../catalog/MemoryCatalog';
import type { ModelCatalog } from '../catalog/ModelCatalog';
import type { SandboxCatalog } from '../catalog/SandboxCatalog';
import type { SkillCatalog } from '../catalog/SkillCatalog';
import type { WebSearchCatalog } from '../catalog/WebSearchCatalog';
import type { IModelProviderStore } from '../db/modelProviderStore';
import {
  listDecisionModelCatalogRoute,
  listMcpServerCatalogRoute,
  listMemoryProviderCatalogRoute,
  listModelProviderCatalogRoute,
  listSandboxProviderCatalogRoute,
  listSkillCatalogRoute,
  listWebSearchProviderCatalogRoute,
} from '../routes/catalogRoutes';
import type { CatalogDecisionModelProvider } from '../schemas/decisionModelCatalog';
import type { CatalogModelProvider } from '../schemas/modelCatalog';
import { TrueFoundryModelProviderStore } from '../truefoundry/TrueFoundryModelProviderStore';

export interface CatalogRouterDeps {
  modelCatalog: ModelCatalog;
  mcpCatalog: McpCatalog;
  skillCatalog: SkillCatalog;
  sandboxCatalog: SandboxCatalog;
  webSearchCatalog: WebSearchCatalog;
  memoryCatalog: MemoryCatalog;
  decisionModelCatalog: DecisionModelCatalog;
  resolveModelProviderStore: (c: Context) => IModelProviderStore;
  resolveRequestContext: ResolveRequestContext;
}

export function createCatalogRouter(deps: CatalogRouterDeps) {
  const listModelProvidersHandler: RouteHandler<typeof listModelProviderCatalogRoute> = async c => {
    const store = deps.resolveModelProviderStore(c);
    if (store instanceof TrueFoundryModelProviderStore) {
      const { tenant_id } = deps.resolveRequestContext(c);
      const data = await store.listGatewayCatalog({ tenant_id });
      return c.json({ data }, 200);
    }
    const loadedProvidersCatalog = deps.modelCatalog.list();
    // make a copy of the loaded providers catalog and add the custom provider sentinel
    const providersCatalog: CatalogModelProvider[] = [...loadedProvidersCatalog];
    providersCatalog.push({
      type: 'custom',
      supported_reasoning_efforts: [...SUPPORTED_REASONING_EFFORTS],
    });
    return c.json({ data: providersCatalog }, 200);
  };

  const listMcpServersHandler: RouteHandler<typeof listMcpServerCatalogRoute> = c => {
    return c.json({ data: [...deps.mcpCatalog.list()] }, 200);
  };

  const listSkillsHandler: RouteHandler<typeof listSkillCatalogRoute> = c => {
    return c.json({ data: [...deps.skillCatalog.list()] }, 200);
  };

  const listSandboxProvidersHandler: RouteHandler<typeof listSandboxProviderCatalogRoute> = c => {
    return c.json({ data: [...deps.sandboxCatalog.list()] }, 200);
  };

  const listWebSearchProvidersHandler: RouteHandler<typeof listWebSearchProviderCatalogRoute> = c => {
    return c.json({ data: [...deps.webSearchCatalog.list()] }, 200);
  };

  const listMemoryProvidersHandler: RouteHandler<typeof listMemoryProviderCatalogRoute> = c => {
    return c.json({ data: [...deps.memoryCatalog.list()] }, 200);
  };

  const listDecisionModelsHandler: RouteHandler<typeof listDecisionModelCatalogRoute> = c => {
    const providers: CatalogDecisionModelProvider[] = [...deps.decisionModelCatalog.list(), { type: 'custom' }];
    return c.json({ data: providers }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listModelProviderCatalogRoute, listModelProvidersHandler);
  router.openapi(listMcpServerCatalogRoute, listMcpServersHandler);
  router.openapi(listSkillCatalogRoute, listSkillsHandler);
  router.openapi(listSandboxProviderCatalogRoute, listSandboxProvidersHandler);
  router.openapi(listWebSearchProviderCatalogRoute, listWebSearchProvidersHandler);
  router.openapi(listMemoryProviderCatalogRoute, listMemoryProvidersHandler);
  router.openapi(listDecisionModelCatalogRoute, listDecisionModelsHandler);
  return router;
}
