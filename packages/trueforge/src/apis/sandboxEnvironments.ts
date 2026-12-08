/**
 * Sandbox environments API (mounted at /api/v1/sandbox-environments).
 * Snapshot builds are not started here — versions land in `pending` for a future controller.
 * Networking secrets sync to Daytona on create/update (plaintext is never persisted).
 */
import { DaytonaError } from '@daytona/sdk';
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { InvalidPageTokenError } from '@truefoundry/trueforge-core/agent-session';
import { SandboxSecretsUnavailableError } from '@truefoundry/trueforge-core/core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Logger } from 'winston';
import {
  canManageOrDeleteEnvironment,
  createdBySubjectFromRequestContext,
  type ResolveRequestContext,
} from '../auth/identity';
import type { IAgentStore } from '../db/agentStore';
import {
  SandboxEnvironmentDefaultConflictError,
  SandboxEnvironmentDisabledError,
  SandboxEnvironmentNameConflictError,
  SandboxEnvironmentVersionConflictError,
  type ExistingSandboxEnvironmentVersion,
  type ISandboxEnvironmentStore,
  type SandboxEnvironmentWithVersion,
} from '../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore, SandboxProviderRecord } from '../db/sandboxProviderStore';
import {
  createSandboxEnvironmentRoute,
  deleteSandboxEnvironmentRoute,
  getSandboxEnvironmentRoute,
  listSandboxEnvironmentsRoute,
  patchSandboxEnvironmentRoute,
  putSandboxEnvironmentRoute,
} from '../routes/sandboxEnvironmentRoutes';
import {
  deleteSandboxEnvironmentSecrets,
  SandboxEnvironmentSecretSyncError,
  syncSandboxEnvironmentSecrets,
} from '../sandbox/environment/syncSecrets';
import {
  buildNextVersion,
  redactManifestSecrets,
  resolveSandboxEnvironmentIdentity,
} from '../sandbox/environment/version';
import {
  getSandboxProviderAuthorizationErrorMessage,
  toE2BSandboxProvider,
  toSandboxProviderFromRecord,
} from '../sandbox/providerUtils';
import {
  RESERVED_SANDBOX_ENVIRONMENT_NAME,
  type CreateSandboxEnvironmentRequest,
  type PatchSandboxEnvironmentRequest,
  type SandboxEnvironment,
  type UpdateSandboxEnvironmentRequest,
} from '../schemas/sandboxEnvironment';
import { MissingStoredSecretError } from '../utils/secretRedaction';

const FORBIDDEN_SANDBOX_ENVIRONMENT_WRITE = 'User does not have permission to edit Sandbox environment';

/** Shared by the delete pre-check and the store's race-safe backstop, so both answer alike. */
function defaultEnvironmentDeleteRejection(name: string): string {
  return `Sandbox environment "${name}" is the default and cannot be deleted`;
}

/** Shared by the disable pre-check and the store's race-safe backstop. */
function defaultEnvironmentDisableRejection(name: string): string {
  return `Sandbox environment "${name}" is the default and cannot be disabled. Make another one the default first.`;
}

function reservedEnvironmentDeleteRejection(): string {
  return `Sandbox environment "${RESERVED_SANDBOX_ENVIRONMENT_NAME}" cannot be deleted`;
}

export interface SandboxEnvironmentsRouterDeps<TTransaction> {
  sandboxEnvironmentStore: ISandboxEnvironmentStore<TTransaction>;
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  sandboxProviderStore: ISandboxProviderStore<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
  logger: Logger;
}

function toSandboxEnvironment({ environment, version }: SandboxEnvironmentWithVersion): SandboxEnvironment {
  const { type, sandbox_provider, ...manifest } = version.manifest;
  void type;
  void sandbox_provider;
  return {
    id: environment.id,
    name: environment.name,
    description: environment.description,
    lifecycle_stage: environment.lifecycle_stage,
    enabled: environment.enabled,
    is_default: environment.is_default,
    status: version.status,
    status_reason: version.status_reason,
    manifest: redactManifestSecrets(manifest),
    created_by_subject: environment.created_by_subject,
    created_at: environment.created_at,
    updated_at: environment.updated_at,
  };
}

/** Resolve the tenant sandbox provider record, if configured. */
async function resolveSandboxProviderRecord(
  providerStore: ISandboxProviderStore,
  tenant_id: string,
): Promise<SandboxProviderRecord | undefined> {
  return providerStore.getSandboxProvider(tenant_id);
}

function sandboxEnvironmentSecretHttpError(error: unknown): { status: 422 | 502; message: string } | undefined {
  if (!(error instanceof SandboxEnvironmentSecretSyncError)) {
    return undefined;
  }
  const authorizationMessage = getSandboxProviderAuthorizationErrorMessage(error.cause);
  if (authorizationMessage !== undefined) {
    return { status: 422, message: authorizationMessage };
  }
  const statusCode = error.cause instanceof DaytonaError ? error.cause.statusCode : undefined;
  if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
    return { status: 422, message: error.message };
  }
  return { status: 502, message: error.message };
}

/** CRUD for sandbox environments. */
export function createSandboxEnvironmentsRouter<TTransaction>(
  deps: SandboxEnvironmentsRouterDeps<TTransaction>,
): OpenAPIHono {
  const { sandboxEnvironmentStore: store, resolveAgentStore, resolveRequestContext, logger } = deps;

  const listHandler: RouteHandler<typeof listSandboxEnvironmentsRoute> = async c => {
    const { tenant_id } = resolveRequestContext(c);
    const { limit, page_token: pageToken } = c.req.valid('query');
    try {
      const listed = await store.listEnvironments({
        tenant_id,
        limit,
        page_token: pageToken,
      });
      return c.json({ data: listed.data.map(toSandboxEnvironment), pagination: listed.pagination }, 200);
    } catch (error) {
      if (error instanceof InvalidPageTokenError) {
        throw new HTTPException(400, { message: error.message, cause: error });
      }
      throw error;
    }
  };

  const getHandler: RouteHandler<typeof getSandboxEnvironmentRoute> = async c => {
    const { tenant_id } = resolveRequestContext(c);
    const { name } = c.req.valid('param');
    const loaded = await store.getEnvironment({
      tenant_id,
      name,
    });
    if (!loaded) {
      return c.json({ error: { message: `Sandbox environment not found: ${name}` } }, 404);
    }
    return c.json({ data: toSandboxEnvironment(loaded) }, 200);
  };

  type WriteSandboxEnvironmentOutcome =
    { kind: 'saved'; environment: SandboxEnvironment } | { kind: 'error'; status: 409 | 422; message: string };

  async function writeSandboxEnvironment({
    c,
    body,
    mode,
    existing,
  }: {
    c: Context;
    body: CreateSandboxEnvironmentRequest | UpdateSandboxEnvironmentRequest;
    mode: 'create' | 'upsert';
    existing: SandboxEnvironmentWithVersion | undefined;
  }): Promise<WriteSandboxEnvironmentOutcome> {
    const requestContext = resolveRequestContext(c);
    const { manifest } = body;
    // Persist under the existing owner so store owner filters still match when a
    // TrueFoundry tenant-admin updates another subject's environment.
    const created_by_subject =
      existing?.environment.created_by_subject ?? createdBySubjectFromRequestContext(requestContext);

    try {
      const provider = await resolveSandboxProviderRecord(deps.sandboxProviderStore, requestContext.tenant_id);
      if (provider === undefined) {
        return { kind: 'error', status: 422, message: 'No sandbox provider configured' };
      }
      const secrets = manifest.networking?.secrets ?? [];
      if (provider.manifest.type === 'e2b') {
        if (secrets.some(secret => secret.injection === undefined)) {
          return {
            kind: 'error',
            status: 422,
            message: 'networking.secrets[].injection is required by the E2B sandbox provider',
          };
        }
        if (secrets.length > 0) {
          try {
            await toE2BSandboxProvider({
              manifest: provider.manifest,
              tenant_id: requestContext.tenant_id,
              logger,
            }).assertSecretsAvailable();
          } catch (error) {
            // Only a missing backend is a client-fixable 422; outages and timeouts surface as server errors.
            if (error instanceof SandboxSecretsUnavailableError) {
              return { kind: 'error', status: 422, message: error.message };
            }
            throw error;
          }
        }
      } else if (secrets.some(secret => secret.injection !== undefined)) {
        return {
          kind: 'error',
          status: 422,
          message: 'networking.secrets[].injection is only supported by the E2B sandbox provider',
        };
      }
      const existingSecrets = existing
        ? await store.listSecretsByEnvironment({ environment_id: existing.environment.id })
        : [];
      const identity = resolveSandboxEnvironmentIdentity(provider.manifest.type);
      const synced_secrets = await syncSandboxEnvironmentSecrets({
        secrets: manifest.networking?.secrets ?? [],
        previous: existing?.version.manifest.networking?.secrets ?? [],
        existing: existingSecrets,
        provider: toSandboxProviderFromRecord({
          record: provider,
          tenant_id: requestContext.tenant_id,
          logger,
        }),
        description: `Secret value of environment ${manifest.name}`,
      });

      const writeInput = {
        tenant_id: requestContext.tenant_id,
        name: manifest.name,
        description: manifest.description ?? '',
        created_by_subject,
        synced_secrets,
        buildVersion: ({
          existing_version,
          existing_manifest,
          existing_external_ref,
        }: ExistingSandboxEnvironmentVersion) =>
          Promise.resolve({
            ...buildNextVersion({
              ...(existing_version !== undefined ? { existing_version } : {}),
              ...(existing_manifest ? { previous_manifest: existing_manifest } : {}),
              ...(existing_external_ref ? { previous_external_ref: existing_external_ref } : {}),
              manifest,
              identity,
            }),
            created_by_subject,
          }),
      };
      const result =
        mode === 'create' ? await store.createEnvironment(writeInput) : await store.upsertEnvironment(writeInput);

      return { kind: 'saved', environment: toSandboxEnvironment(result) };
    } catch (error) {
      if (error instanceof SandboxEnvironmentNameConflictError) {
        return { kind: 'error', status: 409, message: error.message };
      }
      if (error instanceof SandboxEnvironmentVersionConflictError) {
        return { kind: 'error', status: 409, message: 'Sandbox environment was updated concurrently; retry' };
      }
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'Secret value is required', cause: error });
      }
      const secretError = sandboxEnvironmentSecretHttpError(error);
      if (secretError !== undefined) {
        throw new HTTPException(secretError.status, { message: secretError.message, cause: error });
      }
      throw error;
    }
  }

  const createHandler: RouteHandler<typeof createSandboxEnvironmentRoute> = async c => {
    const requestContext = resolveRequestContext(c);
    const body = c.req.valid('json');
    if (!canManageOrDeleteEnvironment(requestContext, { action: 'create', name: body.manifest.name })) {
      return c.json({ error: { message: FORBIDDEN_SANDBOX_ENVIRONMENT_WRITE } }, 403);
    }
    const existing = await store.getEnvironment({ tenant_id: requestContext.tenant_id, name: body.manifest.name });
    if (existing) {
      return c.json({ error: { message: `Sandbox environment with name ${body.manifest.name} already exists` } }, 409);
    }
    const outcome = await writeSandboxEnvironment({ c, body, mode: 'create', existing });
    if (outcome.kind === 'error') {
      return c.json({ error: { message: outcome.message } }, outcome.status);
    }
    return c.json({ data: outcome.environment }, 201);
  };

  // Create-or-update keyed by manifest.name. Reserved `"default"` is rejected by the
  // request schema (400) and {@link canManageOrDeleteEnvironment}; delete uses
  // {@link reservedEnvironmentDeleteRejection}.
  const putHandler: RouteHandler<typeof putSandboxEnvironmentRoute> = async c => {
    const body = c.req.valid('json');
    const requestContext = resolveRequestContext(c);
    if (!canManageOrDeleteEnvironment(requestContext, { action: 'edit', name: body.manifest.name })) {
      return c.json({ error: { message: FORBIDDEN_SANDBOX_ENVIRONMENT_WRITE } }, 403);
    }
    const existing = await store.getEnvironment({
      tenant_id: requestContext.tenant_id,
      name: body.manifest.name,
    });
    const outcome = await writeSandboxEnvironment({ c, body, mode: 'upsert', existing });
    if (outcome.kind === 'error') {
      return c.json({ error: { message: outcome.message } }, outcome.status);
    }
    return c.json({ data: outcome.environment }, 200);
  };

  const deleteHandler: RouteHandler<typeof deleteSandboxEnvironmentRoute> = async c => {
    const requestContext = resolveRequestContext(c);
    const { tenant_id } = requestContext;
    const { name } = c.req.valid('param');
    if (name === RESERVED_SANDBOX_ENVIRONMENT_NAME) {
      return c.json({ error: { message: reservedEnvironmentDeleteRejection() } }, 409);
    }
    if (!canManageOrDeleteEnvironment(requestContext, { action: 'delete', name })) {
      return c.json({ error: { message: FORBIDDEN_SANDBOX_ENVIRONMENT_WRITE } }, 403);
    }
    const agentNames = await resolveAgentStore(c).listAgentNamesUsingSandboxEnvironment({
      tenant_id,
      environment_name: name,
    });
    if (agentNames.length > 0) {
      return c.json(
        {
          error: {
            message: `Sandbox environment "${name}" is referenced by agent(s): ${agentNames.join(', ')}`,
          },
        },
        409,
      );
    }
    const provider = await resolveSandboxProviderRecord(deps.sandboxProviderStore, tenant_id);
    if (provider === undefined) {
      return c.json({ error: { message: 'No sandbox provider configured' } }, 422);
    }
    try {
      const deletedEnvironmentId = await store.deleteEnvironment({
        tenant_id,
        name,
      });
      if (deletedEnvironmentId === undefined) {
        return c.json({}, 200);
      }

      const secrets = await store.listSecretsByEnvironment({ environment_id: deletedEnvironmentId });
      if (secrets.length > 0) {
        await deleteSandboxEnvironmentSecrets({
          secrets,
          provider: toSandboxProviderFromRecord({
            record: provider,
            tenant_id,
            logger,
          }),
        });
      }
      await store.deleteSecretsByEnvironment({ environment_id: deletedEnvironmentId });
      return c.json({}, 200);
    } catch (error) {
      if (error instanceof SandboxEnvironmentDefaultConflictError) {
        return c.json({ error: { message: defaultEnvironmentDeleteRejection(name) } }, 409);
      }
      const secretError = sandboxEnvironmentSecretHttpError(error);
      if (secretError !== undefined) {
        throw new HTTPException(secretError.status, { message: secretError.message, cause: error });
      }
      throw error;
    }
  };

  const patchHandler: RouteHandler<typeof patchSandboxEnvironmentRoute> = async c => {
    const requestContext = resolveRequestContext(c);
    const { tenant_id } = requestContext;
    const { name } = c.req.valid('param');
    const body: PatchSandboxEnvironmentRequest = c.req.valid('json');

    if (!canManageOrDeleteEnvironment(requestContext, { action: 'patch', name })) {
      return c.json({ error: { message: FORBIDDEN_SANDBOX_ENVIRONMENT_WRITE } }, 403);
    }

    const existing = await store.getEnvironment({ tenant_id, name });
    if (!existing) {
      return c.json({ error: { message: `Sandbox environment not found: ${name}` } }, 404);
    }
    if (body.enabled === false && existing.environment.is_default) {
      return c.json({ error: { message: defaultEnvironmentDisableRejection(name) } }, 409);
    }

    let updated: SandboxEnvironmentWithVersion | undefined = existing;
    try {
      // Apply enabled first so `{ enabled: true, is_default: true }` can claim the slot in one call.
      if (body.enabled !== undefined) {
        updated = await store.setEnvironmentEnabled({ tenant_id, name, enabled: body.enabled });
      }
      if (body.is_default === true) {
        updated = await store.setDefaultEnvironment({ tenant_id, name });
      } else if (body.is_default === false) {
        updated = await store.clearDefaultEnvironment({ tenant_id, name });
      }
    } catch (error) {
      if (error instanceof SandboxEnvironmentDisabledError) {
        return c.json({ error: { message: `Sandbox environment "${name}" is disabled; enable it first` } }, 409);
      }
      if (error instanceof SandboxEnvironmentDefaultConflictError) {
        // Disable raced with set-default, or a concurrent default move during set-default.
        if (body.enabled === false) {
          return c.json({ error: { message: defaultEnvironmentDisableRejection(name) } }, 409);
        }
        return c.json({ error: { message: 'Default sandbox environment was changed concurrently; retry' } }, 409);
      }
      throw error;
    }
    if (!updated) {
      return c.json({ error: { message: `Sandbox environment not found: ${name}` } }, 404);
    }
    return c.json({ data: toSandboxEnvironment(updated) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listSandboxEnvironmentsRoute, listHandler);
  router.openapi(getSandboxEnvironmentRoute, getHandler);
  router.openapi(createSandboxEnvironmentRoute, createHandler);
  router.openapi(putSandboxEnvironmentRoute, putHandler);
  router.openapi(patchSandboxEnvironmentRoute, patchHandler);
  router.openapi(deleteSandboxEnvironmentRoute, deleteHandler);
  return router;
}
