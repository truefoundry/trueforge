import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { DecisionModelCatalog } from '../catalog/DecisionModelCatalog';
import type { McpCatalog } from '../catalog/McpCatalog';
import type { MemoryCatalog } from '../catalog/MemoryCatalog';
import type { SandboxCatalog } from '../catalog/SandboxCatalog';
import type { SkillCatalog } from '../catalog/SkillCatalog';
import type { WebSearchCatalog } from '../catalog/WebSearchCatalog';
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

/** Providers an admin can add; chosen once at startup for the active mode. */
export type ListModelProviderCatalog = (c: Context) => Promise<CatalogModelProvider[]>;

export interface CatalogRouterDeps {
  listModelProviderCatalog: ListModelProviderCatalog;
  mcpCatalog: McpCatalog;
  skillCatalog: SkillCatalog;
  sandboxCatalog: SandboxCatalog;
  webSearchCatalog: WebSearchCatalog;
  memoryCatalog: MemoryCatalog;
  decisionModelCatalog: DecisionModelCatalog;
}

export function createCatalogRouter(deps: CatalogRouterDeps) {
  const listModelProvidersHandler: RouteHandler<typeof listModelProviderCatalogRoute> = async c => {
    return c.json({ data: await deps.listModelProviderCatalog(c) }, 200);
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
