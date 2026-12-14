import type { RemoteMcpHeaders, ResolveHeadersResult } from '@truefoundry/trueforge-core/core';
import { beginMcpAuthorization, isMcpAuthRequired, resolveMcpAuth } from '../mcp/auth/mcpDcr';
import { tokenBoundToMcpServerUrl } from '../mcp/auth/mcpOAuthHelpers';
import type { IOAuthTokenStore, OAuthClientRecord } from '../mcp/auth/types';
import { hasAuthorizationHeader, mergeServerHeaders, type PerServerMcpHeaders } from '../runtime/perServerMcpHeaders';
import { resolveConfiguredMcpRequestHeaders, resolveMcpAuthStatus, type McpAuthStatus } from '../schemas/mcpServer';
import {
  McpServerNotFoundError,
  type AuthorizeMcpServerInput,
  type CreateMcpServerInput,
  type DeleteMcpAuthorizationInput,
  type DeleteMcpServerInput,
  type GetMcpServerInput,
  type IMcpServerStore,
  type IMcpServerWithAuthStore,
  type ListMcpServersInput,
  type McpServerRecord,
  type ResolveMcpAuthStatusesInput,
  type UpsertMcpServerInput,
} from './mcpServerStore';
import type { TurnMetadata } from './turnMetadata';

export class McpServerWithAuthStore<TTransaction = never> implements IMcpServerWithAuthStore<TTransaction> {
  readonly #store: IMcpServerStore<TTransaction>;
  readonly #tokenStore: IOAuthTokenStore<TTransaction>;
  readonly #clientName: string;
  readonly #perServerHeaders: PerServerMcpHeaders;

  constructor(input: {
    store: IMcpServerStore<TTransaction>;
    tokenStore: IOAuthTokenStore<TTransaction>;
    clientName: string;
    perServerHeaders?: PerServerMcpHeaders;
  }) {
    this.#store = input.store;
    this.#tokenStore = input.tokenStore;
    this.#clientName = input.clientName;
    this.#perServerHeaders = input.perServerHeaders ?? {};
  }

  listServers(input: ListMcpServersInput, transaction?: TTransaction): Promise<McpServerRecord[]> {
    return this.#store.listServers(input, transaction);
  }

  getServer(input: GetMcpServerInput, transaction?: TTransaction): Promise<McpServerRecord | undefined> {
    return this.#store.getServer(input, transaction);
  }

  getServerForUpdate(input: GetMcpServerInput, transaction: TTransaction): Promise<McpServerRecord | undefined> {
    return this.#store.getServerForUpdate(input, transaction);
  }

  createServer(input: CreateMcpServerInput, transaction?: TTransaction): Promise<McpServerRecord> {
    return this.#store.createServer(input, transaction);
  }

  upsertServer(input: UpsertMcpServerInput, transaction?: TTransaction): Promise<McpServerRecord> {
    return this.#store.upsertServer(input, transaction);
  }

  deleteServer(input: DeleteMcpServerInput, transaction?: TTransaction): Promise<boolean> {
    return this.#store.deleteServer(input, transaction);
  }

  resolveInvokeHeaders(input: {
    record: McpServerRecord;
    userRef: string;
    turnMetadata?: TurnMetadata;
  }): RemoteMcpHeaders {
    const { record } = input;
    const overrideServerHeaders = this.#perServerHeaders[record.name];
    // Authorization in x-tfg-mcp-headers is the credential sent to the MCP. Skip the DCR token, and
    // attach no 401 hook, so a rejection fails instead of starting consent.
    if (overrideServerHeaders !== undefined && hasAuthorizationHeader(overrideServerHeaders)) {
      const configuredHeaders = resolveConfiguredMcpRequestHeaders(record.manifest);
      return mergeServerHeaders({ base: configuredHeaders, override: overrideServerHeaders });
    }
    const resolveHeaders = this.#buildResolveHeaders(input);
    if (overrideServerHeaders === undefined) {
      return resolveHeaders;
    }
    return async () => {
      let resolvedHeaders: ResolveHeadersResult;
      if (typeof resolveHeaders === 'function') {
        resolvedHeaders = await resolveHeaders();
      } else {
        resolvedHeaders = { headers: resolveHeaders };
      }
      if ('authRequired' in resolvedHeaders) {
        return resolvedHeaders;
      }
      return {
        ...resolvedHeaders,
        headers: mergeServerHeaders({ base: resolvedHeaders.headers, override: overrideServerHeaders }),
      };
    };
  }

  /** DCR token (or consent before connect), otherwise the static manifest headers. No 401 hook unless DCR. */
  #buildResolveHeaders(input: { record: McpServerRecord; userRef: string }): RemoteMcpHeaders {
    const { record, userRef } = input;
    if (record.manifest.auth?.type === 'dcr') {
      return async (): Promise<ResolveHeadersResult> => {
        const result = await resolveMcpAuth({
          tokenStore: this.#tokenStore,
          mcpServerStore: this.#store,
          serverId: record.id,
          userRef,
          mcpServerUrl: record.manifest.url,
          mcpServerName: record.name,
          clientName: this.#clientName,
        });
        if (isMcpAuthRequired(result)) {
          // Wire `id` must match RemoteMCP.id (AgentSpec name), not the DB row ULID.
          return {
            authRequired: {
              servers: [{ id: record.name, name: record.name, auth_url: result.authUrl.href }],
            },
          };
        }
        return {
          headers: result.headers,
          // On a 401, start DCR consent; the stored token stays until the callback replaces it.
          onUnauthorized: async () => {
            const authorizationUrl = await beginMcpAuthorization({
              tokenStore: this.#tokenStore,
              mcpServerStore: this.#store,
              serverId: record.id,
              userRef,
              mcpServerUrl: record.manifest.url,
              mcpServerName: record.name,
              clientName: this.#clientName,
            });
            return { servers: [{ id: record.name, name: record.name, auth_url: authorizationUrl.href }] };
          },
        };
      };
    }
    return resolveConfiguredMcpRequestHeaders(record.manifest);
  }

  saveClient(params: { id: string; record: OAuthClientRecord }, transaction?: TTransaction): Promise<void> {
    return this.#store.saveClient(params, transaction);
  }

  getClient(params: { id: string }, transaction?: TTransaction): Promise<OAuthClientRecord | undefined> {
    return this.#store.getClient(params, transaction);
  }

  deleteClient(params: { id: string }, transaction?: TTransaction): Promise<void> {
    return this.#store.deleteClient(params, transaction);
  }

  async resolveAuthStatuses(input: ResolveMcpAuthStatusesInput): Promise<ReadonlyMap<string, McpAuthStatus>> {
    const dcrIds = input.records.filter(record => record.manifest.auth?.type === 'dcr').map(record => record.id);
    const tokens = await this.#tokenStore.getTokens({ ids: dcrIds, userRef: input.userRef });
    const out = new Map<string, McpAuthStatus>();
    for (const record of input.records) {
      const token = tokenBoundToMcpServerUrl(tokens.get(record.id), record.manifest.url);
      out.set(
        record.name,
        resolveMcpAuthStatus({
          manifest: record.manifest,
          ...(token !== undefined ? { token } : {}),
        }),
      );
    }
    return out;
  }

  async authorize(input: AuthorizeMcpServerInput): Promise<McpAuthStatus> {
    const record = await this.#store.getServer({ tenant_id: input.tenant_id, name: input.name });
    if (record === undefined) {
      throw new McpServerNotFoundError(input.name);
    }
    if (record.manifest.auth?.type !== 'dcr') {
      return resolveMcpAuthStatus({ manifest: record.manifest });
    }
    const result = await resolveMcpAuth({
      tokenStore: this.#tokenStore,
      mcpServerStore: this.#store,
      serverId: record.id,
      userRef: input.userRef,
      mcpServerUrl: record.manifest.url,
      mcpServerName: record.name,
      clientName: this.#clientName,
      ...(input.returnTo !== undefined ? { returnTo: input.returnTo } : {}),
    });
    return isMcpAuthRequired(result)
      ? { status: 'auth_required', authorization_url: result.authUrl.href }
      : { status: 'authenticated' };
  }

  async deleteAuthorization(input: DeleteMcpAuthorizationInput): Promise<void> {
    const record = await this.#store.getServer({ tenant_id: input.tenant_id, name: input.name });
    if (record === undefined) {
      throw new McpServerNotFoundError(input.name);
    }
    if (record.manifest.auth?.type === 'dcr') {
      await this.#tokenStore.deleteToken({ id: record.id, userRef: input.userRef });
    }
  }
}
