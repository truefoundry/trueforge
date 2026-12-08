import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import type { Logger } from 'winston';
import { createdBySubjectFromRequestContext, type ResolveRequestContext } from '../auth/identity';
import type { ISandboxEnvironmentStore } from '../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore, SandboxProviderRecord } from '../db/sandboxProviderStore';
import type { WithTransaction } from '../db/transaction';
import { getSandboxProviderRoute, putSandboxProviderRoute } from '../routes/sandboxProviderRoutes';
import { ensureReservedSandboxEnvironment } from '../sandbox/environment/reservedEnv';
import { resolveSandboxEnvironmentIdentity } from '../sandbox/environment/version';
import {
  isDaytonaPermissionError,
  isSandboxProviderAuthError,
  validateSandboxProviderAccess,
} from '../sandbox/providerUtils';
import type { SandboxProviderManifest, UpdateSandboxProviderRequest } from '../schemas/sandboxProvider';
import { MissingStoredSecretError, resolveStoredSecretValue, toRedactedSecretValue } from '../utils/secretRedaction';

export interface SandboxProvidersRouterDeps<TTransaction> {
  sandboxProviderStore: ISandboxProviderStore<TTransaction>;
  sandboxEnvironmentStore: ISandboxEnvironmentStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  logger: Logger;
  resolveRequestContext: ResolveRequestContext;
}

function redactSandboxProvider(manifest: SandboxProviderManifest): SandboxProviderManifest {
  return {
    ...manifest,
    auth: { api_key: toRedactedSecretValue(manifest.auth.api_key) },
  };
}

/**
 * Settings API covers Daytona and E2B; TFY may synthesize a `truefoundry` row without `auth`.
 * A key only carries over within the same provider type, so a redacted stand-in sent while
 * switching providers is rejected instead of reusing the other provider's credential.
 */
function storedApiKey({
  record,
  type,
}: {
  record: SandboxProviderRecord | undefined;
  type: SandboxProviderManifest['type'];
}): string | undefined {
  const manifest = record?.manifest;
  if (manifest === undefined || manifest.type === 'truefoundry' || manifest.type !== type) {
    return undefined;
  }
  return manifest.auth.api_key;
}

/**
 * The reserved environment's template/snapshot lives in one provider account, so a different
 * provider, key or E2B domain needs a fresh build.
 */
function backendChanged({
  previous,
  next,
}: {
  previous: SandboxProviderRecord | undefined;
  next: SandboxProviderManifest;
}): boolean {
  const before = previous?.manifest;
  if (before === undefined || before.type === 'truefoundry') {
    return false;
  }
  if (before.type !== next.type || before.auth.api_key !== next.auth.api_key) {
    return true;
  }
  return before.type === 'e2b' && next.type === 'e2b' && before.domain !== next.domain;
}

/** Admin/settings sandbox provider surface (mounted at /api/v1/settings/sandbox-providers). */
export function createSandboxProvidersRouter<TTransaction>(deps: SandboxProvidersRouterDeps<TTransaction>) {
  const getHandler: RouteHandler<typeof getSandboxProviderRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const store = deps.sandboxProviderStore;
    const record = await store.getSandboxProvider(requestContext.tenant_id);
    const stored = record?.manifest;
    if (stored === undefined || stored.type === 'truefoundry') {
      return c.json({ error: { message: 'No sandbox provider configured' } }, 404);
    }
    return c.json(
      {
        data: {
          manifest: redactSandboxProvider(stored),
        },
      },
      200,
    );
  };

  const putHandler: RouteHandler<typeof putSandboxProviderRoute> = async c => {
    const body: UpdateSandboxProviderRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const store = deps.sandboxProviderStore;
    const incoming = body.manifest;
    const resolveManifest = (existing: SandboxProviderRecord | undefined): SandboxProviderManifest => ({
      ...incoming,
      auth: {
        api_key: resolveStoredSecretValue({
          incoming: incoming.auth.api_key,
          existing: storedApiKey({ record: existing, type: incoming.type }),
        }),
      },
    });
    try {
      const existing = await store.getSandboxProvider(requestContext.tenant_id);
      const resolved = resolveManifest(existing);
      await validateSandboxProviderAccess({
        manifest: resolved,
        tenant_id: requestContext.tenant_id,
        logger: deps.logger,
      });

      const manifest = await deps.withTransaction(async transaction => {
        const locked = await store.getSandboxProviderForUpdate(requestContext.tenant_id, transaction);
        const lockedResolved = resolveManifest(locked);
        const resetPending = backendChanged({ previous: locked, next: lockedResolved });

        await store.upsertSandboxProvider(
          {
            tenant_id: requestContext.tenant_id,
            manifest: lockedResolved,
          },
          transaction,
        );

        await ensureReservedSandboxEnvironment({
          store: deps.sandboxEnvironmentStore,
          tenant_id: requestContext.tenant_id,
          created_by_subject: createdBySubjectFromRequestContext(requestContext),
          identity: resolveSandboxEnvironmentIdentity(lockedResolved.type),
          resetPending,
          transaction,
        });

        return lockedResolved;
      });
      return c.json(
        {
          data: {
            manifest: redactSandboxProvider(manifest),
          },
        },
        200,
      );
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'API key is required', cause: error });
      }
      if (isSandboxProviderAuthError(error)) {
        throw new HTTPException(422, {
          message: 'Sandbox provider rejected the API key — check the credentials',
          cause: error,
        });
      }
      if (isDaytonaPermissionError(error)) {
        throw new HTTPException(422, {
          message:
            'Sandbox provider denied access: the API key is missing required permissions. Grant write:sandboxes, write:snapshots, and delete:snapshots on the key, then try again.',
          cause: error,
        });
      }
      throw error;
    }
  };

  const router = new OpenAPIHono();
  router.openapi(getSandboxProviderRoute, getHandler);
  router.openapi(putSandboxProviderRoute, putHandler);
  return router;
}
