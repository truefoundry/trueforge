/**
 * Admin/settings API surface under /api/v1/settings.
 * Sub-routers (model-providers, mcp-servers, skills, sandbox-providers) mount here.
 * Auth is applied at the /api/v1/settings mount boundary in app.ts (admin when auth is enabled).
 */
import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { Logger } from 'winston';
import type { ResolveRequestContext } from '../auth/identity';
import type { IAgentStore } from '../db/agentStore';
import type { IConfigurationStore } from '../db/configurationStore';
import type { IDecisionModelStore } from '../db/decisionModelStore';
import type { IMcpServerWithAuthStore } from '../db/mcpServerStore';
import type { IMemoryProviderStore } from '../db/memoryProviderStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { ISandboxEnvironmentStore } from '../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore } from '../db/sandboxProviderStore';
import type { WithTransaction } from '../db/transaction';
import type { IWebSearchProviderStore } from '../db/webSearchProviderStore';
import type { IOAuthTokenStore } from '../mcp/auth/types';
import { createDecisionModelsRouter } from './decisionModels';
import { createSettingsMcpServersRouter } from './mcpServers';
import { createMemoryProvidersRouter } from './memoryProviders';
import { createModelProvidersRouter } from './modelProviders';
import { createSandboxProvidersRouter } from './sandboxProviders';
import { createSkillsRouter, type ResolveSkillStore } from './skills';
import { createWebSearchProvidersRouter } from './webSearchProviders';

export interface SettingsRouterDeps<TTransaction> {
  resolveModelProviderStore: (input: { c: Context }) => IModelProviderStore<TTransaction>;
  resolveMcpServerStore: (input: { c: Context }) => IMcpServerWithAuthStore<TTransaction>;
  tokenStore: IOAuthTokenStore<TTransaction>;
  resolveSkillStore: ResolveSkillStore<TTransaction>;
  sandboxProviderStore: ISandboxProviderStore<TTransaction>;
  sandboxEnvironmentStore: ISandboxEnvironmentStore<TTransaction>;
  webSearchProviderStore: IWebSearchProviderStore<TTransaction>;
  memoryProviderStore: IMemoryProviderStore<TTransaction>;
  decisionModelStore: IDecisionModelStore<TTransaction>;
  /** Removing a model also removes it from the tenant's Auto candidates. */
  configurationStore: IConfigurationStore<TTransaction>;
  /** Delete routes refuse to remove a catalog entry an agent still references. */
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  logger: Logger;
  resolveRequestContext: ResolveRequestContext;
}

export function createSettingsRouter<TTransaction>(deps: SettingsRouterDeps<TTransaction>) {
  const router = new OpenAPIHono();
  router.route(
    '/model-providers',
    createModelProvidersRouter({
      resolveModelProviderStore: c => deps.resolveModelProviderStore({ c }),
      resolveAgentStore: deps.resolveAgentStore,
      configurationStore: deps.configurationStore,
      withTransaction: deps.withTransaction,
      resolveRequestContext: deps.resolveRequestContext,
    }),
  );
  router.route(
    '/mcp-servers',
    createSettingsMcpServersRouter({
      resolveMcpServerStore: c => deps.resolveMcpServerStore({ c }),
      resolveAgentStore: deps.resolveAgentStore,
      tokenStore: deps.tokenStore,
      withTransaction: deps.withTransaction,
      logger: deps.logger,
      resolveRequestContext: deps.resolveRequestContext,
    }),
  );
  router.route(
    '/skills',
    createSkillsRouter({
      resolveSkillStore: deps.resolveSkillStore,
      resolveAgentStore: deps.resolveAgentStore,
      withTransaction: deps.withTransaction,
      resolveRequestContext: deps.resolveRequestContext,
    }),
  );
  router.route(
    '/sandbox-providers',
    createSandboxProvidersRouter({
      sandboxProviderStore: deps.sandboxProviderStore,
      sandboxEnvironmentStore: deps.sandboxEnvironmentStore,
      withTransaction: deps.withTransaction,
      logger: deps.logger,
      resolveRequestContext: deps.resolveRequestContext,
    }),
  );
  router.route(
    '/web-search-providers',
    createWebSearchProvidersRouter({
      webSearchProviderStore: deps.webSearchProviderStore,
      resolveRequestContext: deps.resolveRequestContext,
    }),
  );
  router.route(
    '/memory-providers',
    createMemoryProvidersRouter({
      resolveMemoryProviderStore: () => deps.memoryProviderStore,
      resolveRequestContext: deps.resolveRequestContext,
    }),
  );
  router.route(
    '/decision-models',
    createDecisionModelsRouter({
      decisionModelStore: deps.decisionModelStore,
      withTransaction: deps.withTransaction,
      resolveRequestContext: deps.resolveRequestContext,
    }),
  );
  return router;
}
