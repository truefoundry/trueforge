import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { assertSafeOutboundUrl, OUTBOUND_URL_BLOCKED } from '@truefoundry/trueforge-core/core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ResolveRequestContext } from '../auth/identity';
import {
  getAutoModelRoutingForTenant,
  removeAutoCandidateModels,
  type IConfigurationStore,
} from '../db/configurationStore';
import {
  modelPropertiesWarning,
  ModelProviderNameConflictError,
  type IModelProviderStore,
  type ModelProviderRecord,
} from '../db/modelProviderStore';
import type { WithTransaction } from '../db/transaction';
import {
  createModelProviderRoute,
  deleteModelProviderModelRoute,
  deleteModelProviderRoute,
  listModelProvidersRoute,
  putModelProviderRoute,
} from '../routes/modelProviderRoutes';
import { describeAutoRouting } from '../runtime/autoModelRouting';
import {
  modelProviderName,
  toModelProviderManifest,
  type ConfiguredModelInput,
  type ConfiguredModelOutput,
  type ConfiguredModelProvider,
  type CreateModelProviderRequest,
  type ModelProviderManifest,
  type UpdateModelProviderRequest,
} from '../schemas/modelProvider';
import { TrueFoundryModelProviderStore, type GatewaySnapshot } from '../truefoundry/TrueFoundryModelProviderStore';
import { MissingStoredSecretError, resolveStoredSecretValue, toRedactedSecretValue } from '../utils/secretRedaction';

export interface ModelProvidersRouterDeps<TTransaction> {
  resolveModelProviderStore: (c: Context) => IModelProviderStore<TTransaction>;
  configurationStore: IConfigurationStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
}

function redactModelProvider(manifest: ModelProviderManifest): ModelProviderManifest {
  if (!('auth' in manifest) || manifest.auth === undefined) {
    return manifest;
  }
  return {
    ...manifest,
    auth: { api_key: toRedactedSecretValue(manifest.auth.api_key) },
  };
}

/** Drops what only the server sets, so a model that was read and sent back is not stored with stale values. */
function toWritableModel({ model_id, name, canonical_model, properties }: ConfiguredModelInput): ConfiguredModelInput {
  const { context_length, max_output_tokens, reasoning_efforts } = properties;
  return {
    model_id,
    name,
    ...(canonical_model === undefined ? {} : { canonical_model }),
    properties: {
      ...(context_length === undefined ? {} : { context_length }),
      ...(max_output_tokens === undefined ? {} : { max_output_tokens }),
      ...(reasoning_efforts === undefined ? {} : { reasoning_efforts }),
    },
  };
}

function resolveModelProviderManifestForWrite({
  incoming: requested,
  existing,
}: {
  incoming: ModelProviderManifest;
  existing: ModelProviderManifest | undefined;
}): ModelProviderManifest {
  const incoming: ModelProviderManifest = { ...requested, models: requested.models.map(toWritableModel) };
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

function toConfiguredModelOutput({
  record,
  model,
  enabledModelNames,
}: {
  record: ModelProviderRecord;
  model: ConfiguredModelInput;
  enabledModelNames: ReadonlySet<string>;
}): ConfiguredModelOutput {
  const { model_id, name, canonical_model, properties } = toWritableModel(model);
  const identity = { model_id, name, ...(canonical_model === undefined ? {} : { canonical_model }) };
  if (record.unavailable_models?.includes(name) === true) {
    // Nothing is known about it any more, so a missing-properties warning would mislead.
    return {
      ...identity,
      properties: {
        ...properties,
        auto_routing: { supported: false, unsupported_reason: 'The model is no longer available in TrueFoundry.' },
      },
      unavailable: true,
    };
  }
  const warning = modelPropertiesWarning({ properties });
  return {
    ...identity,
    properties: {
      ...properties,
      auto_routing: describeAutoRouting({
        model: { name: `${record.name}/${name}`, canonical_model, cost: undefined },
        enabledModelNames,
      }),
    },
    ...(warning === undefined ? {} : { warning }),
  };
}

function toWireProvider({
  record,
  enabledModelNames,
}: {
  record: ModelProviderRecord;
  enabledModelNames: ReadonlySet<string>;
}): ConfiguredModelProvider {
  return {
    name: record.name,
    manifest: {
      ...redactModelProvider(record.manifest),
      models: record.manifest.models.map(model => toConfiguredModelOutput({ record, model, enabledModelNames })),
    },
  };
}

function qualifiedModelNames({ name, manifest }: { name: string; manifest: ModelProviderManifest }): string[] {
  return manifest.models.map(model => `${name}/${model.name}`);
}

const NO_MODEL_ACCESS_MESSAGE = 'You do not have access to all models in the provided list.';

/** The rows a write works on. In TrueFoundry mode only the selection counts, and reading it makes no gateway call. */
function listStoredProviders<TTransaction>({
  store,
  tenant_id,
  transaction,
}: {
  store: IModelProviderStore<TTransaction>;
  tenant_id: string;
  transaction?: TTransaction;
}): Promise<ModelProviderRecord[]> {
  return store instanceof TrueFoundryModelProviderStore
    ? store.listSelection({ tenant_id }, transaction)
    : store.listProviders({ tenant_id }, transaction);
}

/** The mode decides the provider type: only `truefoundry` in TrueFoundry mode, and never outside it. */
function assertProviderTypesMatchMode<TTransaction>({
  store,
  manifests,
}: {
  store: IModelProviderStore<TTransaction>;
  manifests: ModelProviderManifest[];
}): void {
  const isTrueFoundryMode = store instanceof TrueFoundryModelProviderStore;
  if (manifests.every(manifest => (manifest.type === 'truefoundry') === isTrueFoundryMode)) {
    return;
  }
  throw new HTTPException(400, {
    message: isTrueFoundryMode
      ? 'Only truefoundry model providers can be configured in TrueFoundry mode.'
      : 'TrueFoundry model providers are only available in TrueFoundry mode.',
  });
}

/** The gateway a write checks against and describes its result with; undefined outside TrueFoundry mode or when saving nothing. */
async function loadGatewayForWrite<TTransaction>({
  store,
  tenant_id,
  manifests,
}: {
  store: IModelProviderStore<TTransaction>;
  tenant_id: string;
  manifests: ModelProviderManifest[];
}): Promise<GatewaySnapshot | undefined> {
  return store instanceof TrueFoundryModelProviderStore && manifests.length > 0
    ? store.loadGateway({ tenant_id })
    : undefined;
}

function offeredModelNames(gateway: GatewaySnapshot): string[] {
  return gateway.models.map(model => `${model.accountName}/${model.modelName}`);
}

/** Saved TrueFoundry rows hold only names, so describe them with the gateway read this write already made. */
function describeSaved<TTransaction>({
  store,
  rows,
  gateway,
}: {
  store: IModelProviderStore<TTransaction>;
  rows: ModelProviderRecord[];
  gateway: GatewaySnapshot | undefined;
}): ModelProviderRecord[] {
  return store instanceof TrueFoundryModelProviderStore && gateway !== undefined
    ? store.describeSelection({ rows, gateway })
    : rows;
}

async function assertProviderUrl({ base_url }: ModelProviderManifest): Promise<void> {
  if (base_url === undefined) {
    return;
  }
  try {
    await assertSafeOutboundUrl(base_url);
  } catch (error) {
    const message = error instanceof Error ? error.message : OUTBOUND_URL_BLOCKED;
    throw new HTTPException(400, { message, cause: error });
  }
}

/**
 * Names that must leave Auto's candidates when `next` replaces every stored model: the removed ones, and in
 * TrueFoundry mode the ones the gateway no longer offers, since Auto cannot route to them. Clearing the selection
 * removes them too, although every gateway model is then reachable: a removed model always leaves Auto.
 */
function namesLeavingAuto({
  stored,
  next,
  gateway,
}: {
  stored: string[];
  next: string[];
  gateway: GatewaySnapshot | undefined;
}): string[] {
  const kept = new Set(next);
  if (gateway === undefined) {
    return stored.filter(name => !kept.has(name));
  }
  const offered = offeredModelNames(gateway);
  // With nothing stored every gateway model was selected.
  const previous = stored.length === 0 ? offered : stored;
  const offeredNames = new Set(offered);
  return [...previous.filter(name => !kept.has(name)), ...next.filter(name => !offeredNames.has(name))];
}

export function createModelProvidersRouter<TTransaction>(deps: ModelProvidersRouterDeps<TTransaction>) {
  const toWireProviders = async ({
    records,
    tenant_id,
  }: {
    records: ModelProviderRecord[];
    tenant_id: string;
  }): Promise<ConfiguredModelProvider[]> => {
    const { candidate_models } = await getAutoModelRoutingForTenant({ tenant_id, store: deps.configurationStore });
    const enabledModelNames = new Set(candidate_models);
    return records.map(record => toWireProvider({ record, enabledModelNames }));
  };

  const listHandler: RouteHandler<typeof listModelProvidersRoute> = async c => {
    const { tenant_id } = deps.resolveRequestContext(c);
    const records = await deps.resolveModelProviderStore(c).listProviders({ tenant_id });
    return c.json({ data: await toWireProviders({ records, tenant_id }) }, 200);
  };

  const createHandler: RouteHandler<typeof createModelProviderRoute> = async c => {
    const store = deps.resolveModelProviderStore(c);
    const body: CreateModelProviderRequest = c.req.valid('json');
    const provider = toModelProviderManifest(body.manifest);
    const { tenant_id } = deps.resolveRequestContext(c);
    const name = modelProviderName(provider);
    const added = qualifiedModelNames({ name, manifest: provider });
    assertProviderTypesMatchMode({ store, manifests: [provider] });
    const gateway = await loadGatewayForWrite({ store, tenant_id, manifests: [provider] });
    if (gateway === undefined) {
      await assertProviderUrl(provider);
    } else {
      const offered = new Set(offeredModelNames(gateway));
      if (added.some(model => !offered.has(model))) {
        throw new HTTPException(400, { message: NO_MODEL_ACCESS_MESSAGE });
      }
    }
    try {
      // Create has no prior row; redacted keep resolves to MissingStoredSecretError → 400.
      const manifest = resolveModelProviderManifestForWrite({ incoming: provider, existing: undefined });
      const record = await deps.withTransaction(async transaction => {
        const stored = (await listStoredProviders({ store, tenant_id, transaction })).flatMap(qualifiedModelNames);
        await removeAutoCandidateModels({
          tenant_id,
          store: deps.configurationStore,
          names: namesLeavingAuto({ stored, next: [...stored, ...added], gateway }),
          transaction,
        });
        return store.createProvider({ tenant_id, name, manifest }, transaction);
      });
      const [data] = await toWireProviders({ records: describeSaved({ store, rows: [record], gateway }), tenant_id });
      if (data === undefined) {
        throw new Error(`Created model provider ${name} could not be described`);
      }
      return c.json({ data }, 201);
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
    const manifests = body.manifest.map(toModelProviderManifest);
    const { tenant_id } = deps.resolveRequestContext(c);
    const requestedByName = new Map(manifests.map(manifest => [modelProviderName(manifest), manifest]));
    const next = [...requestedByName].flatMap(([name, manifest]) => qualifiedModelNames({ name, manifest }));

    assertProviderTypesMatchMode({ store, manifests });
    const gateway = await loadGatewayForWrite({ store, tenant_id, manifests });
    if (gateway === undefined) {
      const before = await listStoredProviders({ store, tenant_id });
      const urlBefore = new Map(before.map(row => [row.name, row.manifest.base_url]));
      for (const [name, manifest] of requestedByName) {
        // An unchanged URL was checked when it was saved; checking again would let one dead host block every edit.
        if (urlBefore.get(name) !== manifest.base_url) {
          await assertProviderUrl(manifest);
        }
      }
    }

    try {
      const saved = await deps.withTransaction(async transaction => {
        const rows = await listStoredProviders({ store, tenant_id, transaction });
        const stored = rows.flatMap(qualifiedModelNames);
        if (gateway !== undefined) {
          // A stored model the gateway dropped may stay until an admin removes it.
          const allowed = new Set([...offeredModelNames(gateway), ...stored]);
          if (next.some(name => !allowed.has(name))) {
            throw new HTTPException(400, { message: NO_MODEL_ACCESS_MESSAGE });
          }
        }
        await removeAutoCandidateModels({
          tenant_id,
          store: deps.configurationStore,
          names: namesLeavingAuto({ stored, next, gateway }),
          transaction,
        });
        const written: ModelProviderRecord[] = [];
        // One pass in name order, so concurrent saves take row locks in the same order and cannot deadlock.
        for (const name of [...new Set([...rows.map(row => row.name), ...requestedByName.keys()])].sort()) {
          const requested = requestedByName.get(name);
          if (requested === undefined) {
            await store.deleteProvider({ tenant_id, name }, transaction);
            continue;
          }
          // Read the secret under the row lock, so keeping a key cannot undo a rotation that just committed.
          const existing = await store.getProviderForUpdate({ tenant_id, name }, transaction);
          const manifest = resolveModelProviderManifestForWrite({ incoming: requested, existing: existing?.manifest });
          written.push(await store.upsertProvider({ tenant_id, name, manifest }, transaction));
        }
        return written;
      });
      const records = describeSaved({ store, rows: saved, gateway });
      return c.json({ data: await toWireProviders({ records, tenant_id }) }, 200);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'API key is required', cause: error });
      }
      throw error;
    }
  };

  const deleteHandler: RouteHandler<typeof deleteModelProviderRoute> = async c => {
    const store = deps.resolveModelProviderStore(c);
    const { name } = c.req.valid('param');
    const { tenant_id } = deps.resolveRequestContext(c);
    const deleted = await deps.withTransaction(async transaction => {
      const existing = await store.getProviderForUpdate({ tenant_id, name }, transaction);
      if (existing === undefined) {
        return false;
      }
      await removeAutoCandidateModels({
        tenant_id,
        store: deps.configurationStore,
        names: qualifiedModelNames(existing),
        transaction,
      });
      return store.deleteProvider({ tenant_id, name }, transaction);
    });
    if (!deleted) {
      return c.json({ error: { message: `Model provider not found: ${name}` } }, 404);
    }
    return c.json({}, 200);
  };

  const deleteModelHandler: RouteHandler<typeof deleteModelProviderModelRoute> = async c => {
    const store = deps.resolveModelProviderStore(c);
    const { name, model_name } = c.req.valid('param');
    const { tenant_id } = deps.resolveRequestContext(c);
    const deleted = await deps.withTransaction(async transaction => {
      const existing = await store.getProviderForUpdate({ tenant_id, name }, transaction);
      const models = existing?.manifest.models.filter(model => model.name !== model_name) ?? [];
      if (existing === undefined || models.length === existing.manifest.models.length) {
        return false;
      }
      await removeAutoCandidateModels({
        tenant_id,
        store: deps.configurationStore,
        names: [`${name}/${model_name}`],
        transaction,
      });
      if (models.length === 0) {
        // A provider must keep at least one model.
        return store.deleteProvider({ tenant_id, name }, transaction);
      }
      await store.upsertProvider({ tenant_id, name, manifest: { ...existing.manifest, models } }, transaction);
      return true;
    });
    if (!deleted) {
      return c.json({ error: { message: `Model not found: ${name}/${model_name}` } }, 404);
    }
    return c.json({}, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listModelProvidersRoute, listHandler);
  router.openapi(createModelProviderRoute, createHandler);
  router.openapi(putModelProviderRoute, putHandler);
  router.openapi(deleteModelProviderRoute, deleteHandler);
  router.openapi(deleteModelProviderModelRoute, deleteModelHandler);
  return router;
}
