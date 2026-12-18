import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { assertSafeOutboundUrl, OUTBOUND_URL_BLOCKED } from '@truefoundry/trueforge-core/core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ResolveRequestContext } from '../auth/identity';
import type { IAgentStore } from '../db/agentStore';
import { removeAutoCandidateModels, type IConfigurationStore } from '../db/configurationStore';
import {
  ModelProviderNameConflictError,
  type IModelProviderStore,
  type ModelProviderRecord,
} from '../db/modelProviderStore';
import type { WithTransaction } from '../db/transaction';
import {
  createModelProviderRoute,
  deleteModelProviderRoute,
  listModelProvidersRoute,
  putModelProviderRoute,
} from '../routes/modelProviderRoutes';
import { findCatalogUsageConflict } from '../runtime/catalogUsage';
import type { CatalogTrueFoundryModelProvider } from '../schemas/modelCatalog';
import {
  modelProviderName,
  type ConfiguredModelProvider,
  type CreateModelProviderRequest,
  type ModelProviderManifest,
  type UpdateModelProviderRequest,
} from '../schemas/modelProvider';
import { TrueFoundryModelProviderStore } from '../truefoundry/TrueFoundryModelProviderStore';
import { MissingStoredSecretError, resolveStoredSecretValue, toRedactedSecretValue } from '../utils/secretRedaction';

export interface ModelProvidersRouterDeps<TTransaction> {
  resolveModelProviderStore: (c: Context) => IModelProviderStore<TTransaction>;
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  configurationStore: IConfigurationStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
}

/** Thrown inside a transaction so a refused write rolls back what it already saved, such as pruned Auto candidates. */
class ModelProviderInUseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelProviderInUseError';
  }
}

/** Fully-qualified names an upsert would drop, so agents pointing at them can be caught first. */
function droppedModelNames({
  provider_name,
  existing,
  incoming,
}: {
  provider_name: string;
  existing: ModelProviderManifest | undefined;
  incoming: ModelProviderManifest;
}): string[] {
  if (existing === undefined) {
    return [];
  }
  const kept = new Set(incoming.models.map(model => model.name));
  return existing.models.filter(model => !kept.has(model.name)).map(model => `${provider_name}/${model.name}`);
}

function redactModelProvider(manifest: ModelProviderManifest): ModelProviderManifest {
  if (manifest.auth === undefined) {
    return manifest;
  }
  return {
    ...manifest,
    auth: { api_key: toRedactedSecretValue(manifest.auth.api_key) },
  };
}

function resolveModelProviderManifestForWrite({
  incoming,
  existing,
}: {
  incoming: ModelProviderManifest;
  existing: ModelProviderManifest | undefined;
}): ModelProviderManifest {
  if (!('auth' in incoming) || incoming.auth === undefined) {
    return incoming;
  }
  // A stored API key belongs to its endpoint: a changed base_url must receive the key again.
  const existingApiKey =
    existing && 'auth' in existing && existing.base_url === incoming.base_url ? existing.auth?.api_key : undefined;
  return {
    ...incoming,
    auth: {
      api_key: resolveStoredSecretValue({
        incoming: incoming.auth.api_key,
        existing: existingApiKey,
      }),
    },
  };
}

function toWireProvider(record: ModelProviderRecord): ConfiguredModelProvider {
  return {
    name: record.name,
    manifest: redactModelProvider(record.manifest),
  };
}

/** The gateway catalog, fetched before a transaction opens; undefined outside TrueFoundry mode. */
function gatewayCatalogFor<TTransaction>({
  store,
  tenant_id,
}: {
  store: IModelProviderStore<TTransaction>;
  tenant_id: string;
}): Promise<CatalogTrueFoundryModelProvider[]> | undefined {
  return store instanceof TrueFoundryModelProviderStore ? store.listGatewayCatalog({ tenant_id }) : undefined;
}

function allowedGatewayModelNames({
  catalog,
  accountName,
}: {
  catalog: CatalogTrueFoundryModelProvider[];
  accountName: string;
}): Set<string> {
  const account = catalog.find(entry => entry.name === accountName);
  return new Set(account?.models.map(model => model.name) ?? []);
}

/**
 * Names a write removes from the selection. With nothing stored every gateway model is selected, so the first
 * write also removes the models of every other account.
 */
async function removedSelectionNames<TTransaction>({
  store,
  tenant_id,
  catalog,
  name,
  existing,
  incoming,
  transaction,
}: {
  store: IModelProviderStore<TTransaction>;
  tenant_id: string;
  catalog: CatalogTrueFoundryModelProvider[] | undefined;
  name: string;
  existing: ModelProviderManifest | undefined;
  incoming: ModelProviderManifest;
  transaction: TTransaction;
}): Promise<string[]> {
  if (store instanceof TrueFoundryModelProviderStore && catalog !== undefined) {
    const stored = await store.listSelection({ tenant_id }, transaction);
    if (stored.length === 0) {
      const kept = new Set(incoming.models.map(model => `${name}/${model.name}`));
      return catalog
        .flatMap(account => account.models.map(model => `${account.name}/${model.name}`))
        .filter(fqn => !kept.has(fqn));
    }
  }
  return droppedModelNames({ provider_name: name, existing, incoming });
}

/**
 * In TrueFoundry mode the removed models leave Auto's candidates, and so do selected models the gateway no
 * longer offers, since Auto cannot route to them.
 */
async function pruneAutoCandidates<TTransaction>({
  store,
  configurationStore,
  tenant_id,
  names,
  catalog,
  transaction,
}: {
  store: IModelProviderStore<TTransaction>;
  configurationStore: IConfigurationStore<TTransaction>;
  tenant_id: string;
  names: string[];
  catalog: CatalogTrueFoundryModelProvider[] | undefined;
  transaction: TTransaction;
}): Promise<void> {
  if (!(store instanceof TrueFoundryModelProviderStore)) {
    return;
  }
  const stripped = new Set(names);
  if (catalog !== undefined) {
    const offered = new Set(catalog.flatMap(account => account.models.map(model => `${account.name}/${model.name}`)));
    const selection = await store.listSelection({ tenant_id }, transaction);
    for (const row of selection) {
      for (const model of row.manifest.models) {
        const fqn = `${row.name}/${model.name}`;
        if (!offered.has(fqn)) {
          stripped.add(fqn);
        }
      }
    }
  }
  if (stripped.size > 0) {
    await removeAutoCandidateModels({ tenant_id, store: configurationStore, names: [...stripped], transaction });
  }
}

export function createModelProvidersRouter<TTransaction>(deps: ModelProvidersRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listModelProvidersRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const records = await deps.resolveModelProviderStore(c).listProviders({ tenant_id: requestContext.tenant_id });
    return c.json({ data: records.map(toWireProvider) }, 200);
  };

  const createHandler: RouteHandler<typeof createModelProviderRoute> = async c => {
    const store = deps.resolveModelProviderStore(c);
    const body: CreateModelProviderRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const provider = body.manifest;
    const name = modelProviderName(provider);
    let gatewayCatalog: CatalogTrueFoundryModelProvider[] | undefined;
    if (provider.type === 'truefoundry') {
      gatewayCatalog = await gatewayCatalogFor({ store, tenant_id: requestContext.tenant_id });
      if (gatewayCatalog !== undefined) {
        const allowed = allowedGatewayModelNames({ catalog: gatewayCatalog, accountName: name });
        if (provider.models.some(model => !allowed.has(model.name))) {
          throw new HTTPException(400, { message: 'You do not have access to all models in the provided list.' });
        }
      }
    } else {
      try {
        await assertSafeOutboundUrl(provider.base_url);
      } catch (error) {
        const message = error instanceof Error ? error.message : OUTBOUND_URL_BLOCKED;
        throw new HTTPException(400, { message: message, cause: error });
      }
    }
    try {
      // Create has no prior row; redacted keep resolves to MissingStoredSecretError → 400.
      const manifest = resolveModelProviderManifestForWrite({ incoming: provider, existing: undefined });
      const record = await deps.withTransaction(async transaction => {
        await pruneAutoCandidates({
          store,
          configurationStore: deps.configurationStore,
          tenant_id: requestContext.tenant_id,
          names: await removedSelectionNames({
            store,
            tenant_id: requestContext.tenant_id,
            catalog: gatewayCatalog,
            name,
            existing: undefined,
            incoming: manifest,
            transaction,
          }),
          catalog: gatewayCatalog,
          transaction,
        });
        return store.createProvider({ tenant_id: requestContext.tenant_id, name, manifest }, transaction);
      });
      return c.json({ data: toWireProvider(record) }, 201);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'API key is required', cause: error });
      }
      if (error instanceof ModelProviderNameConflictError) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const putHandler: RouteHandler<typeof putModelProviderRoute> = async c => {
    const store = deps.resolveModelProviderStore(c);
    const body: UpdateModelProviderRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const provider = body.manifest;
    const name = modelProviderName(provider);
    let gatewayCatalog: CatalogTrueFoundryModelProvider[] | undefined;
    let allowedGatewayModels: Set<string> | undefined;
    if (provider.type === 'truefoundry') {
      gatewayCatalog = await gatewayCatalogFor({ store, tenant_id: requestContext.tenant_id });
      if (gatewayCatalog !== undefined) {
        allowedGatewayModels = allowedGatewayModelNames({ catalog: gatewayCatalog, accountName: name });
      }
    } else {
      try {
        await assertSafeOutboundUrl(provider.base_url);
      } catch (error) {
        const message = error instanceof Error ? error.message : OUTBOUND_URL_BLOCKED;
        throw new HTTPException(400, { message: message, cause: error });
      }
    }
    try {
      // Lock → resolve secret from that snapshot → upsert, all in one txn so concurrent keep
      // cannot re-write a secret over a rotate that committed in between.
      const record = await deps.withTransaction(async transaction => {
        const existing = await store.getProviderForUpdate({ tenant_id: requestContext.tenant_id, name }, transaction);
        if (allowedGatewayModels !== undefined) {
          const existingNames = new Set(existing?.manifest.models.map(model => model.name) ?? []);
          if (provider.models.some(model => !allowedGatewayModels.has(model.name) && !existingNames.has(model.name))) {
            throw new HTTPException(400, { message: 'You do not have access to all models in the provided list.' });
          }
        }
        const manifest = resolveModelProviderManifestForWrite({
          incoming: provider,
          existing: existing?.manifest,
        });
        // Only models dropped from this account's stored row can block the write; agents that lose any other
        // model fail when their session starts.
        const conflict = await findCatalogUsageConflict(
          {
            agentStore: deps.resolveAgentStore(c),
            tenant_id: requestContext.tenant_id,
            entity: 'model',
            names: droppedModelNames({ provider_name: name, existing: existing?.manifest, incoming: manifest }),
          },
          transaction,
        );
        if (conflict !== undefined) {
          throw new ModelProviderInUseError(conflict);
        }
        await pruneAutoCandidates({
          store,
          configurationStore: deps.configurationStore,
          tenant_id: requestContext.tenant_id,
          names: await removedSelectionNames({
            store,
            tenant_id: requestContext.tenant_id,
            catalog: gatewayCatalog,
            name,
            existing: existing?.manifest,
            incoming: manifest,
            transaction,
          }),
          catalog: gatewayCatalog,
          transaction,
        });
        return store.upsertProvider({ tenant_id: requestContext.tenant_id, name, manifest }, transaction);
      });
      return c.json({ data: toWireProvider(record) }, 200);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'API key is required', cause: error });
      }
      if (error instanceof ModelProviderInUseError) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const deleteHandler: RouteHandler<typeof deleteModelProviderRoute> = async c => {
    const store = deps.resolveModelProviderStore(c);
    const { name } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const gatewayCatalog = await gatewayCatalogFor({ store, tenant_id: requestContext.tenant_id });
    try {
      const deleted = await deps.withTransaction(async transaction => {
        const existing = await store.getProviderForUpdate({ tenant_id: requestContext.tenant_id, name }, transaction);
        if (existing === undefined) {
          return false;
        }
        // Agents name a model, not a provider, so the provider itself is the reference to check.
        const conflict = await findCatalogUsageConflict(
          {
            agentStore: deps.resolveAgentStore(c),
            tenant_id: requestContext.tenant_id,
            entity: 'model_provider',
            names: [name],
          },
          transaction,
        );
        if (conflict !== undefined) {
          throw new ModelProviderInUseError(conflict);
        }
        await pruneAutoCandidates({
          store,
          configurationStore: deps.configurationStore,
          tenant_id: requestContext.tenant_id,
          names: existing.manifest.models.map(model => `${name}/${model.name}`),
          catalog: gatewayCatalog,
          transaction,
        });
        return store.deleteProvider({ tenant_id: requestContext.tenant_id, name }, transaction);
      });
      if (!deleted) {
        return c.json({ error: { message: `Model provider not found: ${name}` } }, 404);
      }
      return c.json({}, 200);
    } catch (error) {
      if (error instanceof ModelProviderInUseError) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const router = new OpenAPIHono();
  router.openapi(listModelProvidersRoute, listHandler);
  router.openapi(createModelProviderRoute, createHandler);
  router.openapi(putModelProviderRoute, putHandler);
  router.openapi(deleteModelProviderRoute, deleteHandler);
  return router;
}
