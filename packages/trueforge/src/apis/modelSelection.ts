import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { parseModelFqn } from '@truefoundry/trueforge-core/core';
import type { Context } from 'hono';
import type { ResolveRequestContext } from '../auth/identity';
import type { IAgentStore } from '../db/agentStore';
import { getAutoModelRoutingForTenant, type IConfigurationStore } from '../db/configurationStore';
import type { IModelProviderStore, ModelProviderRecord } from '../db/modelProviderStore';
import type { WithTransaction } from '../db/transaction';
import { putModelSelectionRoute } from '../routes/modelProviderRoutes';
import { findCatalogUsageConflict } from '../runtime/catalogUsage';
import { DEFAULT_CONFIGURATION_MANIFEST } from '../schemas/configuration';
import type { ConfiguredModelProvider, UpdateModelSelectionRequest } from '../schemas/modelProvider';
import { TrueFoundryModelProviderStore } from '../truefoundry/TrueFoundryModelProviderStore';

export interface ModelSelectionRouterDeps<TTransaction> {
  resolveModelProviderStore: (c: Context) => IModelProviderStore<TTransaction>;
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  configurationStore: IConfigurationStore;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
}

function toWireProvider(record: ModelProviderRecord): ConfiguredModelProvider {
  if (record.manifest.auth === undefined) {
    return { name: record.name, manifest: record.manifest };
  }
  const { auth: _auth, ...rest } = record.manifest;
  return { name: record.name, manifest: rest };
}

export function createModelSelectionRouter<TTransaction>(deps: ModelSelectionRouterDeps<TTransaction>) {
  const putHandler: RouteHandler<typeof putModelSelectionRoute> = async c => {
    const body: UpdateModelSelectionRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const { tenant_id } = requestContext;
    const store = deps.resolveModelProviderStore(c);
    if (!(store instanceof TrueFoundryModelProviderStore)) {
      return c.json({ error: { message: 'Model selection endpoint is only supported in TrueFoundry mode.' } }, 400);
    }

    const desiredNames = [...new Set(body.names)];
    const gatewayCatalog = await store.listGatewayCatalog({ tenant_id });
    const gatewayModelByFqn = new Map<
      string,
      {
        accountName: string;
        modelName: string;
        model_id: string;
        properties: Record<string, never>;
        canonical_model?: string;
      }
    >();
    for (const provider of gatewayCatalog) {
      if (provider.type !== 'truefoundry') {
        continue;
      }
      for (const model of provider.models) {
        gatewayModelByFqn.set(`${provider.name}/${model.name}`, {
          accountName: provider.name,
          modelName: model.name,
          model_id: model.model_id,
          properties: {},
          ...(model.canonical_model === undefined ? {} : { canonical_model: model.canonical_model }),
        });
      }
    }

    if (desiredNames.some(name => !gatewayModelByFqn.has(name))) {
      return c.json({ error: { message: 'You do not have access to all models in the provided list.' } }, 400);
    }

    const desiredSet = new Set(desiredNames);
    const byAccount = new Map<string, string[]>();
    for (const fqn of desiredNames) {
      const parsed = parseModelFqn(fqn);
      if (parsed === undefined) {
        continue;
      }
      const list = byAccount.get(parsed.providerName);
      if (list === undefined) {
        byAccount.set(parsed.providerName, [parsed.modelName]);
      } else {
        list.push(parsed.modelName);
      }
    }

    const result = await deps.withTransaction(async tx => {
      const existingProviders = await store.listProviders({ tenant_id }, tx);
      const existingTfProviders = existingProviders.filter(row => row.manifest.type === 'truefoundry');
      const removedFqns = existingTfProviders.flatMap(row =>
        row.manifest.models.map(model => `${row.name}/${model.name}`).filter(fqn => !desiredSet.has(fqn)),
      );

      if (removedFqns.length > 0) {
        const usageConflict = await findCatalogUsageConflict({
          tenant_id,
          agentStore: deps.resolveAgentStore(c),
          transaction: tx,
          kind: 'model',
          names: removedFqns,
        });
        if (usageConflict !== undefined) {
          return { status: 409 as const, message: usageConflict };
        }

        // Removing a model also drops it from the Auto candidates. The Auto switch is left alone: if the remaining
        // candidates no longer cover every tier, Auto capability reports why it is unavailable.
        const autoModelRouting = await getAutoModelRoutingForTenant({ tenant_id, store: deps.configurationStore });
        const removedSet = new Set(removedFqns);
        if (autoModelRouting.candidate_models.some(name => removedSet.has(name))) {
          const currentConfig =
            (await deps.configurationStore.getConfiguration(tenant_id))?.manifest ?? DEFAULT_CONFIGURATION_MANIFEST;
          await deps.configurationStore.upsertConfiguration({
            tenant_id,
            manifest: {
              ...currentConfig,
              auto_model_routing: {
                ...currentConfig.auto_model_routing,
                candidate_models: currentConfig.auto_model_routing.candidate_models.filter(
                  name => !removedSet.has(name),
                ),
              },
            },
          });
        }
      }

      for (const existing of existingTfProviders) {
        if (!byAccount.has(existing.name)) {
          await store.deleteProvider({ tenant_id, name: existing.name }, tx);
        }
      }

      for (const [accountName, modelNames] of byAccount.entries()) {
        await store.upsertProvider(
          {
            tenant_id,
            name: accountName,
            manifest: {
              type: 'truefoundry',
              name: accountName,
              models: modelNames.map(modelName => ({
                name: modelName,
                model_id: `${accountName}/${modelName}`,
                properties: {},
              })),
            },
          },
          tx,
        );
      }

      return { status: 200 as const };
    });

    if (result.status === 409) {
      return c.json({ error: { message: result.message } }, 409);
    }

    const updated = await store.listProviders({ tenant_id });
    return c.json({ data: updated.map(toWireProvider) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(putModelSelectionRoute, putHandler);
  return router;
}
