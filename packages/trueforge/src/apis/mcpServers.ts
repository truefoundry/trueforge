import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { SseError } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import {
  assertSafeOutboundUrl,
  extractErrorLogFields,
  isAuthRequired,
  McpConnectionError,
  OUTBOUND_URL_BLOCKED,
  RemoteMCP,
} from '@truefoundry/trueforge-core/core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Logger } from 'winston';
import type { ResolveRequestContext } from '../auth/identity';
import { safeReturnTo } from '../auth/safeReturnTo';
import configuration from '../config';
import type { IAgentStore } from '../db/agentStore';
import {
  McpServerNameConflictError,
  McpServerNotFoundError,
  type IMcpServerWithAuthStore,
  type McpServerRecord,
} from '../db/mcpServerStore';
import type { WithTransaction } from '../db/transaction';
import { createMcpOAuthClient } from '../mcp/auth/mcpDcr';
import { mcpOAuthCallbackUrl } from '../mcp/auth/mcpOAuthHelpers';
import type { IOAuthTokenStore, OAuthClientRecord } from '../mcp/auth/types';
import {
  authorizeMcpServerRoute,
  createMcpServerRoute,
  deleteAuthorizationMcpServerRoute,
  deleteMcpServerRoute,
  getAvailableMcpServerRoute,
  getMcpServerRoute,
  listAvailableMcpServersRoute,
  listMcpServersRoute,
  listMcpServerToolsRoute,
  putMcpServerRoute,
} from '../routes/mcpServerRoutes';
import { findCatalogUsageConflict } from '../runtime/catalogUsage';
import { getMcpConnection } from '../runtime/sessionResources';
import type {
  AvailableMcpServer,
  ConfiguredMcpServer,
  CreateMcpServerRequest,
  McpAuthStatus,
  McpServerManifest,
  UpdateMcpServerRequest,
} from '../schemas/mcpServer';
import { MissingStoredSecretError, resolveStoredSecretValue, toRedactedSecretValue } from '../utils/secretRedaction';

export interface McpServersRouterDeps<TTransaction> {
  resolveMcpServerStore: (c: Context) => IMcpServerWithAuthStore<TTransaction>;
  tokenStore: IOAuthTokenStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  logger: Logger;
  resolveRequestContext: ResolveRequestContext;
}

export interface SettingsMcpServersRouterDeps<TTransaction> extends McpServersRouterDeps<TTransaction> {
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
}

/** Omits keys whose value is `undefined` so wire objects satisfy JSONValue index signatures. */
function omitUndefinedEntries(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

/** Settings wire view: redact header secrets; leave DCR / no-auth manifests unchanged. */
function redactMcpServerManifest(manifest: McpServerManifest): McpServerManifest {
  if (manifest.auth?.type !== 'header') {
    return manifest;
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(manifest.auth.headers)) {
    headers[name] = toRedactedSecretValue(value);
  }
  return {
    ...manifest,
    auth: { type: 'header', headers },
  };
}

/**
 * Strict PUT merge for `auth.type === 'header'`: each header value is always required;
 * redacted values keep the stored secret for the same header name.
 * @throws {MissingStoredSecretError} when keep is requested without a stored header value
 */
function resolveMcpServerManifestForWrite({
  incoming,
  existing,
}: {
  incoming: McpServerManifest;
  existing: McpServerManifest | undefined;
}): McpServerManifest {
  if (incoming.auth?.type !== 'header') {
    return incoming;
  }
  // A stored header secret belongs to its endpoint: it is only reused while the URL is unchanged.
  const existingHeaders =
    existing?.auth?.type === 'header' && existing.url === incoming.url ? existing.auth.headers : undefined;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(incoming.auth.headers)) {
    headers[name] = resolveStoredSecretValue({
      incoming: value,
      existing: existingHeaders?.[name],
    });
  }
  return {
    ...incoming,
    auth: { type: 'header', headers },
  };
}

async function toConfiguredMcpServer<TTransaction>(params: {
  store: IMcpServerWithAuthStore<TTransaction>;
  record: McpServerRecord;
  userRef: string;
}): Promise<ConfiguredMcpServer> {
  const statuses = await params.store.resolveAuthStatuses({
    records: [params.record],
    userRef: params.userRef,
  });
  return {
    name: params.record.name,
    manifest: redactMcpServerManifest(params.record.manifest),
    auth_status: statuses.get(params.record.name) ?? { status: 'auth_required' },
  };
}

function toAvailableMcpServer(params: { record: McpServerRecord; authStatus: McpAuthStatus }): AvailableMcpServer {
  const authType = params.record.manifest.auth?.type;
  return {
    name: params.record.name,
    url: params.record.manifest.url,
    ...(authType !== undefined ? { auth: { type: authType } } : {}),
    auth_status: params.authStatus,
  };
}

async function resolveAvailableMcpServer<TTransaction>(params: {
  store: IMcpServerWithAuthStore<TTransaction>;
  record: McpServerRecord;
  userRef: string;
}): Promise<AvailableMcpServer> {
  const statuses = await params.store.resolveAuthStatuses({
    records: [params.record],
    userRef: params.userRef,
  });
  return toAvailableMcpServer({
    record: params.record,
    authStatus: statuses.get(params.record.name) ?? { status: 'auth_required' },
  });
}

/** Admin/settings MCP CRUD. */
export function createSettingsMcpServersRouter<TTransaction>(deps: SettingsMcpServersRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listMcpServersRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const userRef = requestContext.subject.id;
    const records = await deps.resolveMcpServerStore(c).listServers({
      tenant_id: requestContext.tenant_id,
      names: undefined,
    });
    const statuses = await deps.resolveMcpServerStore(c).resolveAuthStatuses({
      records,
      userRef,
    });
    const data: ConfiguredMcpServer[] = records.map(record => ({
      name: record.name,
      manifest: redactMcpServerManifest(record.manifest),
      auth_status: statuses.get(record.name) ?? { status: 'auth_required' },
    }));
    return c.json({ data }, 200);
  };

  const getHandler: RouteHandler<typeof getMcpServerRoute> = async c => {
    const { name } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const userRef = requestContext.subject.id;
    const record = await deps.resolveMcpServerStore(c).getServer({
      tenant_id: requestContext.tenant_id,
      name,
    });
    if (!record) {
      return c.json({ error: { message: `MCP server not found: ${name}` } }, 404);
    }
    return c.json(
      {
        data: await toConfiguredMcpServer({
          store: deps.resolveMcpServerStore(c),
          record,
          userRef,
        }),
      },
      200,
    );
  };

  const createHandler: RouteHandler<typeof createMcpServerRoute> = async c => {
    const body: CreateMcpServerRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const incomingManifest = body.manifest;

    try {
      await assertSafeOutboundUrl(incomingManifest.url);
    } catch (error) {
      const message = error instanceof Error ? error.message : OUTBOUND_URL_BLOCKED;
      throw new HTTPException(400, { message: message, cause: error });
    }

    // DCR finishes before the txn (remote I/O stays out of withTransaction on create).
    let dcrClientToSave: OAuthClientRecord | undefined;
    if (incomingManifest.auth?.type === 'dcr') {
      try {
        dcrClientToSave = await createMcpOAuthClient({
          mcpServerUrl: incomingManifest.url,
          mcpServerName: incomingManifest.name,
          redirectUri: mcpOAuthCallbackUrl(),
          clientName: configuration.MCP_DCR_OAUTH_CLIENT_NAME,
        });
      } catch (error) {
        deps.logger.error(
          `DCR client registration failed for "${incomingManifest.name}"; rejecting create`,
          extractErrorLogFields(error),
        );
        const message = error instanceof Error ? error.message : 'Failed to register OAuth client for this MCP server';
        return c.json({ error: { message } }, 422);
      }
    }

    let manifest: McpServerManifest;
    try {
      manifest = resolveMcpServerManifestForWrite({
        incoming: incomingManifest,
        existing: undefined,
      });
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'Header secret is required', cause: error });
      }
      throw error;
    }

    try {
      const record = await deps.withTransaction(async transaction => {
        const saved = await deps.resolveMcpServerStore(c).createServer(
          {
            tenant_id: requestContext.tenant_id,
            name: manifest.name,
            manifest,
          },
          transaction,
        );
        if (dcrClientToSave !== undefined) {
          await deps.resolveMcpServerStore(c).saveClient({ id: saved.id, record: dcrClientToSave }, transaction);
        }
        return saved;
      });

      return c.json(
        {
          data: await toConfiguredMcpServer({
            store: deps.resolveMcpServerStore(c),
            record,
            userRef: requestContext.subject.id,
          }),
        },
        201,
      );
    } catch (error) {
      if (error instanceof McpServerNameConflictError) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const putHandler: RouteHandler<typeof putMcpServerRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const userRef = requestContext.subject.id;
    const body: UpdateMcpServerRequest = c.req.valid('json');
    const incomingManifest = body.manifest;

    try {
      await assertSafeOutboundUrl(incomingManifest.url);
    } catch (error) {
      const message = error instanceof Error ? error.message : OUTBOUND_URL_BLOCKED;
      throw new HTTPException(400, { message: message, cause: error });
    }

    try {
      // Lock → resolve secrets → DCR (if needed) → upsert + saveClient in one txn.
      // Exception: MCP put may run `createMcpOAuthClient` inside the write txn that persists
      // `oauth_server`/`oauth_client` so a failed registration rolls back the server write.
      // Bounded by `MCP_OAUTH_HTTP_TIMEOUT_MS` (15s);
      // must stay under `POSTGRES_IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS` (30s).
      const record = await deps.withTransaction(async transaction => {
        const existing = await deps
          .resolveMcpServerStore(c)
          .getServerForUpdate({ tenant_id: requestContext.tenant_id, name: incomingManifest.name }, transaction);
        const manifest = resolveMcpServerManifestForWrite({
          incoming: incomingManifest,
          existing: existing?.manifest,
        });

        let dcrClientToSave: OAuthClientRecord | undefined;
        const urlChanged = existing !== undefined && existing.manifest.url !== manifest.url;
        const leavingDcr = existing?.manifest.auth?.type === 'dcr' && manifest.auth?.type !== 'dcr';
        if (manifest.auth?.type === 'dcr') {
          const existingClient = existing
            ? await deps.resolveMcpServerStore(c).getClient({ id: existing.id }, transaction)
            : undefined;
          // Register when: brand-new server, client was cleared (e.g. invalid_client), or MCP URL changed
          // (resource/AS may differ; reuse would keep stale oauth_server/client for the old AS).
          const needsDcr = existingClient === undefined || urlChanged;
          if (needsDcr) {
            dcrClientToSave = await createMcpOAuthClient({
              mcpServerUrl: manifest.url,
              mcpServerName: manifest.name,
              redirectUri: mcpOAuthCallbackUrl(),
              clientName: configuration.MCP_DCR_OAUTH_CLIENT_NAME,
            });
          }
        }

        const saved = await deps.resolveMcpServerStore(c).upsertServer(
          {
            tenant_id: requestContext.tenant_id,
            name: manifest.name,
            manifest,
          },
          transaction,
        );
        if (dcrClientToSave !== undefined) {
          // New DCR registration (create, missing client, or URL change): replace the shared client.
          await deps.resolveMcpServerStore(c).saveClient({ id: saved.id, record: dcrClientToSave }, transaction);
        } else if (leavingDcr) {
          await deps.resolveMcpServerStore(c).deleteClient({ id: saved.id }, transaction);
        }
        if (urlChanged || leavingDcr) {
          // URL is the OAuth resource/audience and leaving DCR revokes OAuth state — drop every user's
          // tokens and in-flight authorizes so an auth-type toggle cannot carry tokens to a new URL.
          await deps.tokenStore.deleteTokensForServer({ id: saved.id }, transaction);
          await deps.tokenStore.deletePendingAuthorizationsForServer({ id: saved.id }, transaction);
        }
        return saved;
      });

      return c.json(
        {
          data: await toConfiguredMcpServer({
            store: deps.resolveMcpServerStore(c),
            record,
            userRef,
          }),
        },
        200,
      );
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: 'Header secret is required', cause: error });
      }
      if (error instanceof McpConnectionError) {
        deps.logger.error(
          `DCR client registration failed for "${incomingManifest.name}"; rejecting upsert`,
          extractErrorLogFields(error),
        );
        return c.json({ error: { message: error.message } }, 422);
      }
      throw error;
    }
  };

  const deleteHandler: RouteHandler<typeof deleteMcpServerRoute> = async c => {
    const { name } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const store = deps.resolveMcpServerStore(c);
    const outcome = await deps.withTransaction(async transaction => {
      const existing = await store.getServerForUpdate({ tenant_id: requestContext.tenant_id, name }, transaction);
      if (existing === undefined) {
        return { deleted: false, conflict: undefined };
      }
      const conflict = await findCatalogUsageConflict(
        {
          agentStore: deps.resolveAgentStore(c),
          tenant_id: requestContext.tenant_id,
          entity: 'mcp_server',
          names: [name],
        },
        transaction,
      );
      if (conflict !== undefined) {
        return { deleted: false, conflict };
      }
      // Every user's grant for this server dies with it; a later server of the same name
      // is a different OAuth resource and must re-consent.
      await deps.tokenStore.deleteTokensForServer({ id: existing.id }, transaction);
      await deps.tokenStore.deletePendingAuthorizationsForServer({ id: existing.id }, transaction);
      const deleted = await store.deleteServer({ tenant_id: requestContext.tenant_id, name }, transaction);
      return { deleted, conflict: undefined };
    });
    if (outcome.conflict !== undefined) {
      return c.json({ error: { message: outcome.conflict } }, 409);
    }
    if (!outcome.deleted) {
      return c.json({ error: { message: `MCP server not found: ${name}` } }, 404);
    }
    return c.json({}, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listMcpServersRoute, listHandler);
  router.openapi(createMcpServerRoute, createHandler);
  router.openapi(putMcpServerRoute, putHandler);
  router.openapi(getMcpServerRoute, getHandler);
  router.openapi(deleteMcpServerRoute, deleteHandler);
  return router;
}

/** Chat list, tools, and authorize. */
/**
 * HTTP status for a tools/list failure on a server that connected: 502 for an upstream error from either MCP
 * transport (the client falls back from streamable HTTP to SSE), 422 when the upstream answered 401, and undefined
 * for anything else (our own bug, rethrown as a 500).
 */
export function toolsListFailureStatus(error: unknown): 422 | 502 | undefined {
  if (error instanceof StreamableHTTPError || error instanceof SseError) {
    return error.code === 401 ? 422 : 502;
  }
  return error instanceof McpError ? 502 : undefined;
}

export function createMcpServersRouter<TTransaction>(deps: McpServersRouterDeps<TTransaction>) {
  const authorizeHandler: RouteHandler<typeof authorizeMcpServerRoute> = async c => {
    const { name } = c.req.valid('param');
    const { return_to: returnTo } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const userRef = requestContext.subject.id;

    if (returnTo !== undefined && safeReturnTo(returnTo) !== returnTo) {
      return c.json({ error: { message: 'Invalid return_to: must be a same-origin relative path' } }, 400);
    }

    try {
      const authStatus: McpAuthStatus = await deps.resolveMcpServerStore(c).authorize({
        tenant_id: requestContext.tenant_id,
        name,
        userRef,
        ...(returnTo !== undefined ? { returnTo } : {}),
      });
      return c.json(authStatus, 200);
    } catch (error) {
      if (error instanceof HTTPException) {
        throw error;
      }
      if (error instanceof McpServerNotFoundError) {
        return c.json({ error: { message: error.message } }, 404);
      }
      if (error instanceof McpConnectionError) {
        deps.logger.warn(`MCP authorize failed for "${name}"`, extractErrorLogFields(error));
        if (error.statusCode === 400) {
          return c.json({ error: { message: error.message } }, 400);
        }
        if (error.statusCode === 422) {
          return c.json({ error: { message: error.message } }, 422);
        }
        if (error.statusCode === 424) {
          return c.json({ error: { message: error.message } }, 424);
        }
        return c.json({ error: { message: error.message } }, 500);
      }
      deps.logger.error(`MCP authorize unexpected failure for "${name}"`, {
        ...extractErrorLogFields(error),
        reportable_error: { error, extra: { mcp_server_name: name } },
      });
      return c.json({ error: { message: 'Internal server error' } }, 500);
    }
  };

  const listToolsHandler: RouteHandler<typeof listMcpServerToolsRoute> = async c => {
    const { name } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const userRef = requestContext.subject.id;
    // Same url + header resolution as turn execution (store Bearer, DCR, or static headers).
    const connection = await getMcpConnection({
      tenant_id: requestContext.tenant_id,
      name,
      store: deps.resolveMcpServerStore(c),
      userRef,
    });
    if (connection === undefined) {
      return c.json({ error: { message: `MCP server not found: ${name}` } }, 404);
    }
    const remote = new RemoteMCP({
      id: name,
      connection,
      requestTimeoutMs: configuration.MCP_REQUEST_TIMEOUT_MS,
      connectTimeoutMs: configuration.MCP_CONNECT_TIMEOUT_MS,
      maxResponseBytes: configuration.MCP_TOOL_CALL_MAX_RESPONSE_BYTES,
      logger: deps.logger,
      signal: c.req.raw.signal,
    });
    try {
      const response = await remote.listTools();
      if (isAuthRequired(response)) {
        return c.json({ error: { message: `MCP server "${name}" requires authentication` } }, 422);
      }
      // `@`-prefixed names are reserved for tool selectors (e.g. `@all`), so they cannot be picked as literal names.
      if (response.result.tools.some(tool => tool.name.startsWith('@'))) {
        return c.json({ error: { message: 'MCP tool names cannot start with @' } }, 422);
      }
      const data = response.result.tools.map(tool => omitUndefinedEntries({ ...tool }));
      return c.json({ data }, 200);
    } catch (error) {
      if (error instanceof McpConnectionError) {
        deps.logger.warn(`MCP tools/list failed for "${name}"`, extractErrorLogFields(error));
        if (error.statusCode === 401) {
          return c.json({ error: { message: error.message } }, 422);
        }
        return c.json({ error: { message: error.message } }, 502);
      }
      // The server connected but rejected or timed out on tools/list: an upstream failure, not ours.
      const status = toolsListFailureStatus(error);
      if (status !== undefined && error instanceof Error) {
        deps.logger.warn(`MCP tools/list failed for "${name}"`, extractErrorLogFields(error));
        const message = `MCP server "${name}" failed to list tools: ${error.message}`;
        return c.json({ error: { message } }, status);
      }
      throw error;
    } finally {
      await remote.close();
    }
  };

  const deleteAuthorizationHandler: RouteHandler<typeof deleteAuthorizationMcpServerRoute> = async c => {
    const { name } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const userRef = requestContext.subject.id;
    try {
      const record = await deps.resolveMcpServerStore(c).getServer({
        tenant_id: requestContext.tenant_id,
        name,
      });
      if (!record) {
        return c.json({ error: { message: `MCP server not found: ${name}` } }, 404);
      }
      await deps.resolveMcpServerStore(c).deleteAuthorization({
        tenant_id: requestContext.tenant_id,
        name,
        userRef,
      });
      return c.json(
        {
          data: await toConfiguredMcpServer({
            store: deps.resolveMcpServerStore(c),
            record,
            userRef,
          }),
        },
        200,
      );
    } catch (error) {
      if (error instanceof McpServerNotFoundError) {
        return c.json({ error: { message: error.message } }, 404);
      }
      throw error;
    }
  };

  const getAvailableHandler: RouteHandler<typeof getAvailableMcpServerRoute> = async c => {
    const { name } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const record = await deps.resolveMcpServerStore(c).getServer({
      tenant_id: requestContext.tenant_id,
      name,
    });
    if (!record) {
      return c.json({ error: { message: `MCP server not found: ${name}` } }, 404);
    }
    return c.json(
      {
        data: await resolveAvailableMcpServer({
          store: deps.resolveMcpServerStore(c),
          record,
          userRef: requestContext.subject.id,
        }),
      },
      200,
    );
  };

  const router = new OpenAPIHono();
  router.openapi(listAvailableMcpServersRoute, async c => {
    const requestContext = deps.resolveRequestContext(c);
    const userRef = requestContext.subject.id;
    const records = await deps.resolveMcpServerStore(c).listServers({
      tenant_id: requestContext.tenant_id,
      names: undefined,
    });
    const statuses = await deps.resolveMcpServerStore(c).resolveAuthStatuses({
      records,
      userRef,
    });
    const data: AvailableMcpServer[] = records.map(record =>
      toAvailableMcpServer({
        record,
        authStatus: statuses.get(record.name) ?? { status: 'auth_required' },
      }),
    );
    return c.json({ data }, 200);
  });
  router.openapi(listMcpServerToolsRoute, listToolsHandler);
  router.openapi(authorizeMcpServerRoute, authorizeHandler);
  router.openapi(deleteAuthorizationMcpServerRoute, deleteAuthorizationHandler);
  router.openapi(getAvailableMcpServerRoute, getAvailableHandler);
  return router;
}
