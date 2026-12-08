import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { assertSafeOutboundUrl, OUTBOUND_URL_BLOCKED } from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import type { ResolveRequestContext } from '../auth/identity';
import {
  DecisionModelDefaultConflictError,
  DecisionModelNameConflictError,
  type DecisionModelRecord,
  type IDecisionModelStore,
} from '../db/decisionModelStore';
import type { WithTransaction } from '../db/transaction';
import {
  createDecisionModelRoute,
  deleteDecisionModelRoute,
  listDecisionModelsRoute,
  patchDecisionModelRoute,
  putDecisionModelRoute,
} from '../routes/decisionModelRoutes';
import type {
  ConfiguredDecisionModel,
  CreateDecisionModelRequest,
  DecisionModelManifest,
  PatchDecisionModelRequest,
  UpdateDecisionModelRequest,
} from '../schemas/decisionModel';
import {
  isRedactedSecretValue,
  MissingStoredSecretError,
  resolveStoredSecretValue,
  toRedactedSecretValue,
} from '../utils/secretRedaction';

export interface DecisionModelsRouterDeps<TTransaction> {
  decisionModelStore: IDecisionModelStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
}

function redactDecisionModel(manifest: DecisionModelManifest): DecisionModelManifest {
  return {
    ...manifest,
    auth: { api_key: toRedactedSecretValue(manifest.auth.api_key) },
  };
}

/** Thrown inside the save transaction so a kept key never travels to a different endpoint. */
class EndpointChangedKeyKeptError extends Error {
  constructor() {
    super('Endpoint changed with the stored key kept');
    this.name = 'EndpointChangedKeyKeptError';
  }
}

function sameOrigin({ a, b }: { a: string; b: string }): boolean {
  return new URL(a).origin === new URL(b).origin;
}

const DEFAULT_CHANGED_MESSAGE = 'Default decision model was changed concurrently; retry';

function toWireDecisionModel(record: DecisionModelRecord): ConfiguredDecisionModel {
  return { name: record.name, is_default: record.is_default, manifest: redactDecisionModel(record.manifest) };
}

async function assertSafeBaseUrl(manifest: DecisionModelManifest): Promise<void> {
  try {
    await assertSafeOutboundUrl(manifest.base_url);
  } catch (error) {
    const message = error instanceof Error ? error.message : OUTBOUND_URL_BLOCKED;
    throw new HTTPException(400, { message, cause: error });
  }
}

export function createDecisionModelsRouter<TTransaction>(deps: DecisionModelsRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listDecisionModelsRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const records = await deps.decisionModelStore.listDecisionModels({ tenant_id: requestContext.tenant_id });
    return c.json({ data: records.map(toWireDecisionModel) }, 200);
  };

  const createHandler: RouteHandler<typeof createDecisionModelRoute> = async c => {
    const body: CreateDecisionModelRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const incoming = body.manifest;
    await assertSafeBaseUrl(incoming);
    try {
      // Create has no prior row; a redacted key resolves to MissingStoredSecretError → 400.
      const manifest: DecisionModelManifest = {
        ...incoming,
        auth: { api_key: resolveStoredSecretValue({ incoming: incoming.auth.api_key, existing: undefined }) },
      };
      const record = await deps.withTransaction(transaction =>
        deps.decisionModelStore.createDecisionModel(
          { tenant_id: requestContext.tenant_id, name: manifest.name, manifest },
          transaction,
        ),
      );
      return c.json({ data: toWireDecisionModel(record) }, 201);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'API key is required', cause: error });
      }
      if (error instanceof DecisionModelNameConflictError) {
        return c.json({ error: { message: error.message } }, 409);
      }
      if (error instanceof DecisionModelDefaultConflictError) {
        return c.json({ error: { message: DEFAULT_CHANGED_MESSAGE } }, 409);
      }
      throw error;
    }
  };

  const putHandler: RouteHandler<typeof putDecisionModelRoute> = async c => {
    const store = deps.decisionModelStore;
    const body: UpdateDecisionModelRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const incoming = body.manifest;
    await assertSafeBaseUrl(incoming);
    try {
      // Lock → resolve secret from that snapshot → upsert, all in one txn so concurrent keep
      // cannot re-write a secret over a rotate that committed in between.
      const record = await deps.withTransaction(async transaction => {
        const existing = await store.getDecisionModelForUpdate(
          { tenant_id: requestContext.tenant_id, name: incoming.name },
          transaction,
        );
        // A kept key is only for the endpoint it was saved with; a new endpoint needs a key typed for it.
        if (
          existing !== undefined &&
          isRedactedSecretValue(incoming.auth.api_key) &&
          !sameOrigin({ a: existing.manifest.base_url, b: incoming.base_url })
        ) {
          throw new EndpointChangedKeyKeptError();
        }
        const manifest: DecisionModelManifest = {
          ...incoming,
          auth: {
            api_key: resolveStoredSecretValue({
              incoming: incoming.auth.api_key,
              existing: existing?.manifest.auth.api_key,
            }),
          },
        };
        return await store.upsertDecisionModel(
          { tenant_id: requestContext.tenant_id, name: manifest.name, manifest },
          transaction,
        );
      });
      return c.json({ data: toWireDecisionModel(record) }, 200);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'API key is required', cause: error });
      }
      if (error instanceof EndpointChangedKeyKeptError) {
        throw new HTTPException(400, { message: 'Enter the API key again when changing the endpoint', cause: error });
      }
      if (error instanceof DecisionModelDefaultConflictError) {
        return c.json({ error: { message: DEFAULT_CHANGED_MESSAGE } }, 409);
      }
      throw error;
    }
  };

  const patchHandler: RouteHandler<typeof patchDecisionModelRoute> = async c => {
    const store = deps.decisionModelStore;
    const { name } = c.req.valid('param');
    const body: PatchDecisionModelRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const key = { tenant_id: requestContext.tenant_id, name };
    try {
      const record = await deps.withTransaction(transaction =>
        body.is_default
          ? store.setDefaultDecisionModel(key, transaction)
          : store.clearDefaultDecisionModel(key, transaction),
      );
      if (record === undefined) {
        return c.json({ error: { message: `Decision model not found: ${name}` } }, 404);
      }
      return c.json({ data: toWireDecisionModel(record) }, 200);
    } catch (error) {
      if (error instanceof DecisionModelDefaultConflictError) {
        return c.json({ error: { message: DEFAULT_CHANGED_MESSAGE } }, 409);
      }
      throw error;
    }
  };

  const deleteHandler: RouteHandler<typeof deleteDecisionModelRoute> = async c => {
    const store = deps.decisionModelStore;
    const { name } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const key = { tenant_id: requestContext.tenant_id, name };
    const outcome = await deps.withTransaction(async transaction => {
      const existing = await store.getDecisionModelForUpdate(key, transaction);
      if (existing === undefined) {
        return 'not_found';
      }
      if (existing.is_default) {
        return 'is_default';
      }
      await store.deleteDecisionModel(key, transaction);
      return 'deleted';
    });
    if (outcome === 'not_found') {
      return c.json({ error: { message: `Decision model not found: ${name}` } }, 404);
    }
    if (outcome === 'is_default') {
      return c.json(
        { error: { message: `Decision model "${name}" is the default; make another the default or clear it first` } },
        409,
      );
    }
    return c.json({}, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listDecisionModelsRoute, listHandler);
  router.openapi(createDecisionModelRoute, createHandler);
  router.openapi(putDecisionModelRoute, putHandler);
  router.openapi(patchDecisionModelRoute, patchHandler);
  router.openapi(deleteDecisionModelRoute, deleteHandler);
  return router;
}
