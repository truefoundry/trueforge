import {
  elapsedSeconds,
  extractErrorLogFields,
  getOperationMetrics,
  httpStatusClass,
  type ServiceFoundryOperation,
  type ServiceFoundryOutcome,
} from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import { LRUCache } from 'lru-cache';
import { fetch as undiciFetch, type Dispatcher } from 'undici';
import type { Logger } from 'winston';
import { z } from 'zod';

import { TRUEFORGE_USER_AGENT } from '../packageVersion';
import type { McpAuthStatus } from '../schemas/mcpServer';
import { createInternalTlsDispatcher, normalizeInternalTlsUrl, type InternalTlsOptions } from './internalTls';
import { mapResolvedAgentSkillVersions, type ResolvedAgentSkillVersion } from './mapSfyAgentSkills';
import { parseSfyMcpAuthStatus, parseSfyMcpAuthorizeResult, type SfyMcpAuthSource } from './mapSfyMcpServers';

/** How long a tenant control-plane URL stays cached between SFY lookups. */
const TENANT_CONTROL_PLANE_URL_TTL_MS = 5 * 60 * 1000;
/** Bound cache size so long-lived processes do not retain unbounded tenant URLs. */
const TENANT_CONTROL_PLANE_URL_CACHE_MAX = 500;

const INTEGRATIONS_PATH = 'v1/provider-integrations';
const INSTALLATIONS_PATH = 'v1/llm-gateway/installations';
const MCP_SERVERS_PATH = 'v1/mcp';
const TFG_AGENTS_PATH = 'internal/tfg/agents';
const TFG_AGENT_SKILL_VERSIONS_RESOLVE_PATH = 'internal/tfg/agent-skill-versions/resolve';
const TFG_SECRETS_PATH = 'internal/tfg/secrets';
const SECRETS_PATH = 'v1/secrets';
const SECRET_GROUPS_PATH = 'v1/secret-groups';
const AGENT_SKILLS_PATH = 'v1/agent-skills';
const AGENT_SKILL_VERSIONS_PATH = 'v1/agent-skill-versions';
const SESSION_PATH = 'v1/session';
const OAUTH2_TOKEN_PATH = 'v1/oauth2/token';
const TENANT_PUBLIC_CONFIG_PATH = 'v1/tenants/config/public';
const AGENT_PERMISSIONS_PATH = 'v1/authorize/permissions';
const VEND_TOKEN_PATH = 'internal/vend-token';
const SUBJECTS_PEEK_PATH = 'v1/subjects/peek';
/** Peek ids travel in the `filter` query param; chunk so the URL stays well under server header limits. */
export const PEEK_IDS_CHUNK_SIZE = 50;
const AGENT_SKILLS_PAGE_SIZE = 100;
/** SFY resolve `@ArrayMaxSize(50)` — chunk larger AgentSpec skill lists. */
const AGENT_SKILL_RESOLVE_CHUNK_SIZE = 50;

/** Slack waits 3s for a webhook reply, and its signature cannot be checked without the secret. */
const SECRET_VALUES_TIMEOUT_MS = 2_000;

/**
 * Fields required to build RequestContext from ServiceFoundry `GET /v1/session`.
 * Wire shape is camelCase (Nest Session + exposed `subject()`).
 * Unauthenticated callers get HTTP 200 with `user: null`.
 */
const SessionSubjectSchema = z.object({
  subjectId: z.string().min(1),
  subjectType: z.string().min(1),
  subjectDisplayName: z.string().nullable().optional(),
  subjectSlug: z.string().nullable().optional(),
});

const SessionTeamSchema = z.object({
  id: z.string().min(1),
});

const GetSessionUserSchema = z.object({
  tenantName: z.string().min(1),
  roles: z.array(z.string()),
  subject: SessionSubjectSchema,
  teams: z.array(SessionTeamSchema).nullish(),
});

const GetSessionUnauthenticatedSchema = z.object({
  user: z.null(),
});

const GetSessionAuthenticatedSchema = z.object({
  user: GetSessionUserSchema,
});

const GetSessionWireSchema = z.union([GetSessionUnauthenticatedSchema, GetSessionAuthenticatedSchema]);

/** Authenticated session payload returned by {@link TrueFoundryServiceFoundryServerClient.getSession}. */
export type GetSessionResponse = z.infer<typeof GetSessionAuthenticatedSchema>;

/**
 * `GET /v1/session?tenantName=` with the service API key — tenant `controlPlaneURL`
 * for MCP OAuth redirect origin. CP URL comes from the query tenant.
 */
const TenantControlPlaneUrlSchema = z.object({
  controlPlaneURL: z.url(),
});

const TenantPublicConfigSchema = z.object({
  tenantName: z.string().min(1),
});

const ListResponseSchema = z.union([
  z.array(z.unknown()),
  z.object({
    data: z.array(z.unknown()).catch([]),
    pagination: z.object({ total: z.number().optional() }).optional(),
  }),
]);

type ListResponse = z.infer<typeof ListResponseSchema>;

/** Public methods that call ServiceFoundry, and the operation label each one records. */
const SERVICE_FOUNDRY_OPERATIONS: {
  readonly listProviderIntegrations: ServiceFoundryOperation;
  readonly listGatewayInstallations: ServiceFoundryOperation;
  readonly listMcpServers: ServiceFoundryOperation;
  readonly getMcpServerByName: ServiceFoundryOperation;
  readonly putRemoteAgent: ServiceFoundryOperation;
  readonly deleteRemoteAgent: ServiceFoundryOperation;
  readonly listAgentSkills: ServiceFoundryOperation;
  readonly listAgentSkillVersions: ServiceFoundryOperation;
  readonly resolveAgentSkillVersions: ServiceFoundryOperation;
  readonly getMcpAuthorize: ServiceFoundryOperation;
  readonly getMcpAuthStatus: ServiceFoundryOperation;
  readonly deleteMcpAuth: ServiceFoundryOperation;
  readonly getSession: ServiceFoundryOperation;
  readonly getTenantControlPlaneUrl: ServiceFoundryOperation;
  readonly refreshSession: ServiceFoundryOperation;
  readonly getTenantNameForHost: ServiceFoundryOperation;
  readonly getAgentPermissions: ServiceFoundryOperation;
  readonly getTenantPermissions: ServiceFoundryOperation;
  readonly vendToken: ServiceFoundryOperation;
  readonly peekUsers: ServiceFoundryOperation;
  readonly peekTeams: ServiceFoundryOperation;
  readonly peekVirtualAccounts: ServiceFoundryOperation;
  readonly listSecretFqns: ServiceFoundryOperation;
  readonly canReadSecrets: ServiceFoundryOperation;
  readonly getSecretValues: ServiceFoundryOperation;
} = {
  listProviderIntegrations: 'model_providers',
  listGatewayInstallations: 'gateway_installations',
  listMcpServers: 'mcp_servers',
  getMcpServerByName: 'mcp_servers',
  putRemoteAgent: 'agents',
  deleteRemoteAgent: 'agents',
  listAgentSkills: 'skills',
  listAgentSkillVersions: 'skills',
  resolveAgentSkillVersions: 'skills',
  getMcpAuthorize: 'mcp_servers',
  getMcpAuthStatus: 'mcp_servers',
  deleteMcpAuth: 'mcp_servers',
  getSession: 'get_session',
  getTenantControlPlaneUrl: 'get_session',
  refreshSession: 'get_session',
  getTenantNameForHost: 'get_session',
  getAgentPermissions: 'agent_permissions',
  getTenantPermissions: 'tenant_permissions',
  vendToken: 'vend_token',
  peekUsers: 'users',
  peekTeams: 'teams',
  peekVirtualAccounts: 'virtual_accounts',
  listSecretFqns: 'secrets',
  canReadSecrets: 'secrets',
  getSecretValues: 'secrets',
};

const ServiceFoundryErrorSchema = z.object({
  message: z.union([z.string(), z.array(z.string())]).optional(),
});

/** Wire shape from PUT `/internal/tfg/agents` — keep `agentId` only here. */
const PutRemoteAgentResponseSchema = z.object({
  agentId: z.string().min(1),
});

const AgentPermissionSchema = z.enum(['READ_AGENT', 'USE_AGENT', 'MANAGE_AGENT', 'DELETE_AGENT']);
export type AgentPermission = z.infer<typeof AgentPermissionSchema>;

/** ServiceFoundry may return grants we do not use; drop them instead of failing. */
const AgentPermissionsSchema = z.record(
  z.string(),
  z.array(z.string()).transform(permissions =>
    permissions.flatMap(permission => {
      const parsed = AgentPermissionSchema.safeParse(permission);
      return parsed.success ? [parsed.data] : [];
    }),
  ),
);
export type AgentPermissions = z.infer<typeof AgentPermissionsSchema>;

const VendTokenResponseSchema = z.object({
  subjectToken: z.string().min(1),
  actorToken: z.string().min(1),
});

export type VendedTokens = z.infer<typeof VendTokenResponseSchema>;

/** Only the user half of `GET v1/subjects/peek`; teams and other kinds are ignored. */
const PeekUserSchema = z.object({
  id: z.string().min(1),
  name: z.string().nullish(),
  email: z.string().min(1),
});

const PeekUsersResponseSchema = z.object({
  users: z.array(PeekUserSchema),
  totalUsers: z.number().int().nonnegative(),
});

export type PeekUser = z.infer<typeof PeekUserSchema>;
export type PeekUsersResponse = z.infer<typeof PeekUsersResponseSchema>;

/** Peeked teams and virtual accounts carry only an id and a name. */
const PeekNamedSubjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});

const PeekTeamsResponseSchema = z.object({
  teams: z.array(PeekNamedSubjectSchema),
});

const PeekVirtualAccountsResponseSchema = z.object({
  virtualAccounts: z.array(PeekNamedSubjectSchema),
});

const SecretGroupsResponseSchema = z.object({
  data: z.array(z.object({ associatedSecrets: z.array(z.object({ fqn: z.string().min(1) })) })),
});

const SecretValuesResponseSchema = z.object({
  secrets: z.array(z.object({ fqn: z.string(), value: z.string().min(1) })),
});

export type PeekNamedSubject = z.infer<typeof PeekNamedSubjectSchema>;

export interface PutRemoteAgentInput {
  accessToken: string;
  name: string;
  description: string;
  /** Every model the agent may run on (`provider/model`); each gets a grant. */
  models: readonly string[];
  mcp_servers: string[];
}

export interface PutRemoteAgentResult {
  externalId: string;
}

export interface DeleteRemoteAgentInput {
  accessToken: string;
  externalId: string;
}

async function readServiceFoundryErrorMessage(
  response: Awaited<ReturnType<typeof undiciFetch>>,
): Promise<string | undefined> {
  const body = await response.json().catch(() => undefined);
  const parsed = ServiceFoundryErrorSchema.safeParse(body);
  const message = parsed.success ? parsed.data.message : undefined;
  return Array.isArray(message) ? message.join(', ') : message;
}

export type ProviderIntegrationFilter =
  { provider_account_name: string; name: string } | { provider_account_names: readonly string[] };

function providerIntegrationFilterQuery(filter: ProviderIntegrationFilter | undefined): Record<string, string> {
  if (filter === undefined) {
    return {};
  }
  if ('provider_account_names' in filter) {
    // `provider_account_name` takes one account only.
    return {
      newFilters: JSON.stringify([
        { name: 'providerAccountName', operator: 'IN', value: filter.provider_account_names },
      ]),
    };
  }
  return { provider_account_name: filter.provider_account_name, name: filter.name };
}

function listPage(response: ListResponse): unknown[] {
  return Array.isArray(response) ? response : response.data;
}

function listPaginationTotal(response: ListResponse): number | undefined {
  return Array.isArray(response) ? undefined : response.pagination?.total;
}

export class TrueFoundryServiceFoundryServerClient {
  readonly #baseUrl: string;
  readonly #logger: Logger;
  readonly #dispatcher: Dispatcher | undefined;
  readonly #httpTimeoutMs: number;
  readonly #httpAgentTimeoutMs: number;
  readonly #apiKey: string;
  readonly #controlPlaneUrlByTenant = new LRUCache<string, string>({
    max: TENANT_CONTROL_PLANE_URL_CACHE_MAX,
    ttl: TENANT_CONTROL_PLANE_URL_TTL_MS,
  });
  readonly #tenantNameByHost = new LRUCache<string, string>({
    max: TENANT_CONTROL_PLANE_URL_CACHE_MAX,
    ttl: TENANT_CONTROL_PLANE_URL_TTL_MS,
  });

  constructor(input: {
    serviceFoundryServerUrl: string;
    logger: Logger;
    tls: InternalTlsOptions;
    httpTimeoutMs: number;
    httpAgentTimeoutMs: number;
    /** Service API key for vend-token and other privileged SFY calls. */
    apiKey: string;
  }) {
    const tls = input.tls;
    this.#baseUrl = normalizeInternalTlsUrl({ url: input.serviceFoundryServerUrl, enabled: tls.enabled }).replace(
      /\/+$/,
      '',
    );
    this.#dispatcher = createInternalTlsDispatcher(tls);
    this.#logger = input.logger;
    this.#httpTimeoutMs = input.httpTimeoutMs;
    this.#httpAgentTimeoutMs = input.httpAgentTimeoutMs;
    this.#apiKey = input.apiKey;
  }

  /** Service API key (`TRUEFOUNDRY_API_KEY`); callers pass it explicitly when needed. */
  get apiKey(): string {
    return this.#apiKey;
  }

  /**
   * Model integrations. No limit/offset → full match set in one response.
   * `filter` narrows it to one model, or to every model of some accounts.
   * `mergeParams` folds provider defaults into `metadata.params`, which
   * is the only params list the model mapping reads.
   */
  async listProviderIntegrations(input: {
    accessToken: string;
    filter?: ProviderIntegrationFilter;
  }): Promise<unknown[]> {
    const query: Record<string, string> = {
      type: 'model',
      mergeParams: 'true',
      ...providerIntegrationFilterQuery(input.filter),
    };
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.listProviderIntegrations,
      url: this.#url(INTEGRATIONS_PATH, query),
      accessToken: input.accessToken,
      method: 'GET',
    });
    return listPage(this.#parseListResponse(payload));
  }

  listGatewayInstallations(accessToken: string): Promise<unknown> {
    return this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.listGatewayInstallations,
      url: this.#url(INSTALLATIONS_PATH),
      accessToken,
      method: 'GET',
    });
  }

  async listMcpServers(input: { accessToken: string; names?: readonly string[] }): Promise<unknown[]> {
    const query: Record<string, string> =
      input.names === undefined
        ? {}
        : {
            filter: JSON.stringify({
              op: 'and',
              values: [{ field: 'name', op: 'IN', values: [...input.names] }],
            }),
          };
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.listMcpServers,
      url: this.#url(MCP_SERVERS_PATH, query),
      accessToken: input.accessToken,
      method: 'GET',
    });
    return listPage(this.#parseListResponse(payload));
  }

  /** Resolve one MCP server by name (`name EQUAL`, limit 1). */
  async getMcpServerByName(input: { accessToken: string; name: string }): Promise<unknown> {
    const filter = JSON.stringify({
      op: 'and',
      values: [{ field: 'name', op: 'EQUAL', value: input.name }],
    });
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.getMcpServerByName,
      url: this.#url(MCP_SERVERS_PATH, { filter, limit: '1', offset: '0' }),
      accessToken: input.accessToken,
      method: 'GET',
    });
    const rows = listPage(this.#parseListResponse(payload));
    if (rows.length > 1) {
      this.#logger.warn('TrueFoundry ServiceFoundry MCP name filter returned multiple rows', {
        name: input.name,
        count: rows.length,
      });
    }
    return rows[0];
  }

  /** PUT `/internal/tfg/agents` — create/reuse remote agent + sync model/MCP grants. */
  async putRemoteAgent(input: PutRemoteAgentInput): Promise<PutRemoteAgentResult> {
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.putRemoteAgent,
      url: this.#url(TFG_AGENTS_PATH),
      accessToken: input.accessToken,
      method: 'PUT',
      timeoutMs: this.#httpAgentTimeoutMs,
      body: {
        name: input.name,
        description: input.description,
        models: input.models,
        mcp_servers: input.mcp_servers,
      },
    });
    const parsed = PutRemoteAgentResponseSchema.safeParse(payload);
    if (!parsed.success) {
      this.#logger.error('TrueFoundry ServiceFoundry put remote agent returned an unexpected response', {
        ...extractErrorLogFields(parsed.error),
        reportable_error: { error: parsed.error },
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry put remote agent returned an unexpected response',
        cause: parsed.error,
      });
    }
    return { externalId: parsed.data.agentId };
  }

  /** DELETE `/internal/tfg/agents/:id` — remove remote agent. Missing agent (404) is success. */
  async deleteRemoteAgent(input: DeleteRemoteAgentInput): Promise<void> {
    await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.deleteRemoteAgent,
      url: this.#url(`${TFG_AGENTS_PATH}/${encodeURIComponent(input.externalId)}`),
      accessToken: input.accessToken,
      method: 'DELETE',
      timeoutMs: this.#httpAgentTimeoutMs,
      notFoundOk: true,
    });
  }

  /** `GET /v1/agent-skills` with empty skills excluded. */
  async listAgentSkills(input: { accessToken: string }): Promise<unknown[]> {
    return this.#listAllPages({
      operation: SERVICE_FOUNDRY_OPERATIONS.listAgentSkills,
      path: AGENT_SKILLS_PATH,
      accessToken: input.accessToken,
      query: { include_empty_agent_skills: 'false' },
      limit: AGENT_SKILLS_PAGE_SIZE,
    });
  }

  /** `GET /v1/agent-skill-versions?fqn=` (one row) or `?agent_skill_id=` (all versions). */
  async listAgentSkillVersions(input: {
    accessToken: string;
    fqn?: string;
    agent_skill_id?: string;
  }): Promise<unknown[]> {
    const query: Record<string, string> = {};
    if (input.fqn !== undefined) {
      query['fqn'] = input.fqn;
    }
    if (input.agent_skill_id !== undefined) {
      query['agent_skill_id'] = input.agent_skill_id;
    }
    return this.#listAllPages({
      operation: SERVICE_FOUNDRY_OPERATIONS.listAgentSkillVersions,
      path: AGENT_SKILL_VERSIONS_PATH,
      accessToken: input.accessToken,
      query,
      limit: AGENT_SKILLS_PAGE_SIZE,
    });
  }

  /**
   * `POST /internal/tfg/agent-skill-versions/resolve`. Chunks to 50 FQNs.
   * Caller supplies the token. Failures: SFY HTTP errors from `#requestJson` (401/403/424/500); unexpected body → 500.
   */
  async resolveAgentSkillVersions(input: {
    accessToken: string;
    skills: readonly {
      fqn: string;
      include_skill_md_content?: boolean;
      include_presigned_url?: boolean;
    }[];
  }): Promise<ResolvedAgentSkillVersion[]> {
    if (input.skills.length === 0) {
      return [];
    }
    const resolved: ResolvedAgentSkillVersion[] = [];
    for (let i = 0; i < input.skills.length; i += AGENT_SKILL_RESOLVE_CHUNK_SIZE) {
      const chunk = input.skills.slice(i, i + AGENT_SKILL_RESOLVE_CHUNK_SIZE);
      const payload = await this.#requestJson({
        operation: SERVICE_FOUNDRY_OPERATIONS.resolveAgentSkillVersions,
        url: this.#url(TFG_AGENT_SKILL_VERSIONS_RESOLVE_PATH),
        accessToken: input.accessToken,
        method: 'POST',
        body: {
          skills: chunk.map(({ fqn, include_skill_md_content = false, include_presigned_url = false }) => ({
            fqn,
            include_skill_md_content,
            include_presigned_url,
          })),
        },
      });
      try {
        resolved.push(...mapResolvedAgentSkillVersions(payload));
      } catch (error) {
        this.#logger.error('TrueFoundry ServiceFoundry resolve agent-skill-versions returned an unexpected response', {
          ...extractErrorLogFields(error),
        });
        throw new HTTPException(500, {
          message: 'TrueFoundry ServiceFoundry resolve agent-skill-versions returned an unexpected response',
          cause: error,
        });
      }
    }
    return resolved;
  }

  /** Offset/limit list until empty page or `pagination.total`. */
  async #listAllPages(input: {
    operation: ServiceFoundryOperation;
    path: string;
    accessToken: string;
    query?: Record<string, string>;
    limit: number;
  }): Promise<unknown[]> {
    const items: unknown[] = [];
    for (;;) {
      const payload = await this.#requestJson({
        operation: input.operation,
        url: this.#url(input.path, {
          ...input.query,
          offset: String(items.length),
          limit: String(input.limit),
        }),
        accessToken: input.accessToken,
        method: 'GET',
      });
      const response = this.#parseListResponse(payload);
      const page = listPage(response);
      items.push(...page);
      const total = listPaginationTotal(response);
      if (page.length === 0 || (total !== undefined && items.length >= total)) {
        return items;
      }
    }
  }

  /** Per-subject authorize; includes a consent URL when auth is required. */
  async getMcpAuthorize(input: {
    accessToken: string;
    mcpServerId: string;
    redirectURL?: string;
    gatewayBaseURL?: string;
  }): Promise<McpAuthStatus> {
    const search: Record<string, string> = {};
    if (input.redirectURL !== undefined) {
      search['redirectURL'] = input.redirectURL;
    }
    if (input.gatewayBaseURL !== undefined) {
      search['gatewayBaseURL'] = input.gatewayBaseURL;
    }
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.getMcpAuthorize,
      url: this.#url(`${MCP_SERVERS_PATH}/${encodeURIComponent(input.mcpServerId)}/authorize`, search),
      accessToken: input.accessToken,
      method: 'GET',
    });
    try {
      return parseSfyMcpAuthorizeResult(payload);
    } catch (error) {
      this.#logger.error('TrueFoundry ServiceFoundry MCP authorize returned an unexpected response', {
        mcpServerId: input.mcpServerId,
        ...extractErrorLogFields(error),
        reportable_error: { error, extra: { mcp_server_id: input.mcpServerId } },
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry MCP authorize returned an unexpected response',
        cause: error,
      });
    }
  }

  /** Per-subject auth status without seeding a consent URL. */
  async getMcpAuthStatus(input: {
    accessToken: string;
    mcpServerId: string;
    subjectId: string;
    subjectType: string;
  }): Promise<McpAuthStatus> {
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.getMcpAuthStatus,
      url: this.#url(`${MCP_SERVERS_PATH}/${encodeURIComponent(input.mcpServerId)}/auth/status`, {
        subjectId: input.subjectId,
        subjectType: input.subjectType,
      }),
      accessToken: input.accessToken,
      method: 'GET',
    });
    try {
      return parseSfyMcpAuthStatus(payload);
    } catch (error) {
      this.#logger.error('TrueFoundry ServiceFoundry MCP auth status returned an unexpected response', {
        mcpServerId: input.mcpServerId,
        ...extractErrorLogFields(error),
        reportable_error: { error, extra: { mcp_server_id: input.mcpServerId } },
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry MCP auth status returned an unexpected response',
        cause: error,
      });
    }
  }

  /** Revoke the subject's OAuth token or auth-override. */
  async deleteMcpAuth(input: {
    accessToken: string;
    mcpServerId: string;
    subjectId: string;
    subjectType: string;
    authSource: SfyMcpAuthSource;
  }): Promise<void> {
    await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.deleteMcpAuth,
      url: this.#url(`${MCP_SERVERS_PATH}/${encodeURIComponent(input.mcpServerId)}/auth`),
      accessToken: input.accessToken,
      method: 'DELETE',
      body: {
        subjectId: input.subjectId,
        subjectType: input.subjectType,
        authSource: input.authSource,
      },
    });
  }

  /**
   * `GET v1/session` for RequestContext mapping (always called with a bearer token).
   * SFY optional-auth soft failure (`user: null` on 200) → 401; malformed → 500.
   */
  async getSession(accessToken: string): Promise<GetSessionResponse> {
    let payload: unknown;
    try {
      payload = await this.#requestJson({
        operation: SERVICE_FOUNDRY_OPERATIONS.getSession,
        url: this.#url(SESSION_PATH),
        accessToken,
        method: 'GET',
      });
    } catch (error) {
      if (error instanceof HTTPException && (error.status === 401 || error.status === 403)) {
        throw error;
      }
      throw new HTTPException(500, {
        message: 'TrueFoundry ServiceFoundry session request failed',
        cause: error,
      });
    }
    const parsed = GetSessionWireSchema.safeParse(payload);
    if (!parsed.success) {
      throw new HTTPException(500, {
        message: 'TrueFoundry ServiceFoundry session response was malformed',
        cause: parsed.error,
      });
    }
    if (parsed.data.user === null) {
      throw new HTTPException(401, { message: 'Authentication required' });
    }
    return parsed.data;
  }

  /**
   * Tenant control-plane URL from `GET v1/session?tenantName=` (service API key).
   * Cached per tenant for 5 minutes.
   */
  async getTenantControlPlaneUrl(input: { tenantName: string }): Promise<string> {
    const cached = this.#controlPlaneUrlByTenant.get(input.tenantName);
    if (cached !== undefined) {
      return cached;
    }

    let payload: unknown;
    try {
      payload = await this.#requestJson({
        operation: SERVICE_FOUNDRY_OPERATIONS.getTenantControlPlaneUrl,
        url: this.#url(SESSION_PATH, { tenantName: input.tenantName }),
        accessToken: this.#apiKey,
        method: 'GET',
      });
    } catch (error) {
      const causeString = error instanceof Error ? error.message : String(error);
      throw new HTTPException(500, {
        message: `TrueFoundry ServiceFoundry session request failed: ${causeString}`,
        cause: error,
      });
    }
    const parsed = TenantControlPlaneUrlSchema.safeParse(payload);
    if (!parsed.success) {
      throw new HTTPException(500, {
        message: 'TrueFoundry ServiceFoundry session response was malformed',
        cause: parsed.error,
      });
    }
    const controlPlaneURL = parsed.data.controlPlaneURL;
    this.#controlPlaneUrlByTenant.set(input.tenantName, controlPlaneURL);
    return controlPlaneURL;
  }

  /** `POST v1/oauth2/token` refresh grant; returns ServiceFoundry's `Set-Cookie` values. Rejection → 401. */
  async refreshSession(input: {
    refreshToken: string;
    tenantName: string;
    forwardedHeaders: Record<string, string>;
  }): Promise<string[]> {
    let setCookies: string[] = [];
    try {
      await this.#requestJson({
        operation: SERVICE_FOUNDRY_OPERATIONS.refreshSession,
        url: this.#url(OAUTH2_TOKEN_PATH),
        method: 'POST',
        headers: { ...input.forwardedHeaders, cookie: `refreshToken=${encodeURIComponent(input.refreshToken)}` },
        body: { grantType: 'refresh_token', tenantName: input.tenantName },
        onResponse: response => {
          setCookies = response.headers.getSetCookie();
        },
      });
    } catch (error) {
      if (error instanceof HTTPException && error.status !== 500) {
        throw new HTTPException(401, { message: 'Session refresh failed', cause: error });
      }
      throw error;
    }
    return setCookies;
  }

  /** Tenant owning `hostName` from the public tenant config. Cached per host for 5 minutes. */
  async getTenantNameForHost(hostName: string): Promise<string> {
    const cached = this.#tenantNameByHost.get(hostName);
    if (cached !== undefined) {
      return cached;
    }
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.getTenantNameForHost,
      url: this.#url(TENANT_PUBLIC_CONFIG_PATH, { hostName }),
      method: 'GET',
    });
    const parsed = TenantPublicConfigSchema.safeParse(payload);
    if (!parsed.success) {
      throw new HTTPException(500, {
        message: 'TrueFoundry ServiceFoundry tenant config response was malformed',
        cause: parsed.error,
      });
    }
    this.#tenantNameByHost.set(hostName, parsed.data.tenantName);
    return parsed.data.tenantName;
  }

  async getAgentPermissions(input: {
    accessToken: string;
    externalIds?: readonly string[];
  }): Promise<AgentPermissions> {
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.getAgentPermissions,
      url: this.#url(AGENT_PERMISSIONS_PATH, {
        resourceType: 'agent',
        v2: 'true',
        ...(input.externalIds === undefined ? {} : { resourceIds: JSON.stringify(input.externalIds) }),
      }),
      accessToken: input.accessToken,
      method: 'GET',
    });
    const parsed = AgentPermissionsSchema.safeParse(payload);
    if (!parsed.success) {
      this.#logger.error('TrueFoundry ServiceFoundry agent permissions response was malformed', {
        ...extractErrorLogFields(parsed.error),
        reportable_error: { error: parsed.error },
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry agent permissions response was malformed',
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  /**
   * `GET v1/authorize/permissions?resourceType=tenant&v2=true` — flat action list
   * (tenant + root-account merged), same as the platform FE Create Agent check.
   */
  async getTenantPermissions(input: { accessToken: string }): Promise<string[]> {
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.getTenantPermissions,
      url: this.#url(AGENT_PERMISSIONS_PATH, { resourceType: 'tenant', v2: 'true' }),
      accessToken: input.accessToken,
      method: 'GET',
    });
    const parsed = z.array(z.string()).safeParse(payload);
    if (!parsed.success) {
      this.#logger.error('TrueFoundry ServiceFoundry tenant permissions response was malformed', {
        ...extractErrorLogFields(parsed.error),
        reportable_error: { error: parsed.error },
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry tenant permissions response was malformed',
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  /**
   * `GET v1/subjects/peek` for active tenant users, with the caller's token.
   * Search needs `limit`, since ServiceFoundry returns every match without one. An id lookup returns
   * at most one user per id, so it sends no paging.
   */
  async peekUsers(
    input:
      | { accessToken: string; name?: string; limit: number; offset: number }
      | { accessToken: string; ids: readonly string[] },
  ): Promise<PeekUsersResponse> {
    const search: Record<string, string> =
      'ids' in input
        ? { filter: JSON.stringify({ subjects: input.ids.map(id => ({ subjectType: 'user', subjectId: id })) }) }
        : {
            filter: JSON.stringify({
              subjectType: ['user'],
              ...(input.name === undefined ? {} : { name: input.name }),
            }),
            limit: String(input.limit),
            offset: String(input.offset),
          };
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.peekUsers,
      url: this.#url(SUBJECTS_PEEK_PATH, search),
      accessToken: input.accessToken,
      method: 'GET',
    });
    const parsed = PeekUsersResponseSchema.safeParse(payload);
    if (!parsed.success) {
      this.#logger.error('TrueFoundry ServiceFoundry subjects response was malformed', {
        ...extractErrorLogFields(parsed.error),
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry subjects response was malformed',
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  /** `GET v1/subjects/peek` for tenant teams by id, with the caller's token. */
  async peekTeams(input: { accessToken: string; ids: readonly string[] }): Promise<PeekNamedSubject[]> {
    const { teams } = await this.#peekSubjectsByIds({
      ...input,
      operation: SERVICE_FOUNDRY_OPERATIONS.peekTeams,
      subjectType: 'team',
      schema: PeekTeamsResponseSchema,
    });
    return teams;
  }

  /** `GET v1/subjects/peek` for tenant virtual accounts by id, with the caller's token. */
  async peekVirtualAccounts(input: { accessToken: string; ids: readonly string[] }): Promise<PeekNamedSubject[]> {
    const { virtualAccounts } = await this.#peekSubjectsByIds({
      ...input,
      operation: SERVICE_FOUNDRY_OPERATIONS.peekVirtualAccounts,
      subjectType: 'virtualaccount',
      schema: PeekVirtualAccountsResponseSchema,
    });
    return virtualAccounts;
  }

  async #peekSubjectsByIds<T>(input: {
    accessToken: string;
    ids: readonly string[];
    operation: ServiceFoundryOperation;
    subjectType: string;
    schema: z.ZodType<T>;
  }): Promise<T> {
    const payload = await this.#requestJson({
      operation: input.operation,
      url: this.#url(SUBJECTS_PEEK_PATH, {
        filter: JSON.stringify({ subjects: input.ids.map(id => ({ subjectType: input.subjectType, subjectId: id })) }),
      }),
      accessToken: input.accessToken,
      method: 'GET',
    });
    const parsed = input.schema.safeParse(payload);
    if (!parsed.success) {
      this.#logger.error('TrueFoundry ServiceFoundry subjects response was malformed', {
        ...extractErrorLogFields(parsed.error),
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry subjects response was malformed',
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  /**
   * `GET v1/secret-groups` with the caller's token: `tenant:group:key` of every secret in groups the caller can see.
   * Without a `limit` ServiceFoundry returns every group. Some may be listed whose value the caller cannot read.
   */
  async listSecretFqns(input: { accessToken: string }): Promise<string[]> {
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.listSecretFqns,
      url: this.#url(SECRET_GROUPS_PATH, { secretGroupAttributes: 'id,fqn', secretAttributes: 'id,fqn' }),
      accessToken: input.accessToken,
      method: 'GET',
    });
    const { data } = this.#parseSecretsResponse({ payload, schema: SecretGroupsResponseSchema });
    return data.flatMap(group => group.associatedSecrets.map(secret => secret.fqn));
  }

  /** `POST v1/secrets` with the caller's token. ServiceFoundry answers 404 unless the caller can read every one. */
  async canReadSecrets(input: { accessToken: string; fqns: readonly string[] }): Promise<boolean> {
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.canReadSecrets,
      url: this.#url(SECRETS_PATH),
      accessToken: input.accessToken,
      method: 'POST',
      body: { secretFqns: input.fqns, withValue: false },
      notFoundOk: true,
    });
    return payload !== undefined;
  }

  /**
   * `POST internal/tfg/secrets` (up to 5 refs) with the service API key, so it reads any secret in the tenant: check
   * the caller first. Values in request order; undefined when one does not exist or has no value.
   */
  async getSecretValues(input: { tenantName: string; refs: readonly string[] }): Promise<string[] | undefined> {
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.getSecretValues,
      url: this.#url(TFG_SECRETS_PATH),
      accessToken: this.#apiKey,
      method: 'POST',
      body: { tenant_name: input.tenantName, fqns: input.refs },
      timeoutMs: SECRET_VALUES_TIMEOUT_MS,
      notFoundOk: true,
    });
    if (payload === undefined) {
      return undefined;
    }
    const { secrets } = this.#parseSecretsResponse({
      payload,
      schema: SecretValuesResponseSchema.refine(
        response =>
          response.secrets.length === input.refs.length &&
          response.secrets.every((secret, index) => secret.fqn === input.refs[index]),
        'Secrets do not match the requested refs',
      ),
    });
    return secrets.map(secret => secret.value);
  }

  #parseSecretsResponse<T>({ payload, schema }: { payload: unknown; schema: z.ZodType<T> }): T {
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      this.#logger.error('TrueFoundry ServiceFoundry secrets response was malformed', {
        ...extractErrorLogFields(parsed.error),
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry secrets response was malformed',
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  /**
   * Exchange a TrueFoundry API key for dual agent-scoped tokens.
   * Wire `actorToken` is the agent identity. Wire `subjectToken` is the user with the agent in `act`.
   * Without a `subject` (the agent acting on its own), both are the agent identity's token.
   * Authenticated with the server API key, not the user bearer.
   *
   * This is where agent access is enforced for saved-agent turns (including schedules): ServiceFoundry
   * checks the subject's USE_AGENT grant (agent RBAC lives there) before minting tokens.
   */
  async vendToken(input: {
    subject?: { id: string; type: string; display_name: string };
    agentId: string;
    tenantName: string;
  }): Promise<VendedTokens> {
    const payload = await this.#requestJson({
      operation: SERVICE_FOUNDRY_OPERATIONS.vendToken,
      url: this.#url(VEND_TOKEN_PATH),
      accessToken: this.#apiKey,
      method: 'POST',
      body: {
        identity: {
          tenantName: input.tenantName,
          ...(input.subject === undefined ? {} : { subject: { id: input.subject.id, type: input.subject.type } }),
          actor: { id: input.agentId, type: 'agent' },
        },
      },
    });
    const parsed = VendTokenResponseSchema.safeParse(payload);
    if (!parsed.success) {
      this.#logger.error('TrueFoundry ServiceFoundry vend-token response was malformed', {
        ...extractErrorLogFields(parsed.error),
        reportable_error: { error: parsed.error },
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry vend-token response was malformed',
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  #parseListResponse(payload: unknown): ListResponse {
    const parsed = ListResponseSchema.safeParse(payload);
    if (!parsed.success) {
      this.#logger.error('TrueFoundry ServiceFoundry server returned an unexpected list response', {
        ...extractErrorLogFields(parsed.error),
        reportable_error: { error: parsed.error },
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry server returned an unexpected list response',
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  #url(path: string, search?: Record<string, string>): URL {
    const url = new URL(`${this.#baseUrl}/${path}`);
    if (search !== undefined) {
      for (const [key, value] of Object.entries(search)) {
        url.searchParams.set(key, value);
      }
    }
    return url;
  }

  async #requestJson(input: {
    operation: ServiceFoundryOperation;
    url: URL;
    /** Omitted for public ServiceFoundry endpoints. */
    accessToken?: string;
    method: 'GET' | 'DELETE' | 'POST' | 'PUT';
    headers?: Record<string, string>;
    body?: unknown;
    timeoutMs?: number;
    /** Resolve to undefined on HTTP 404 instead of throwing. */
    notFoundOk?: boolean;
    onResponse?: (response: Awaited<ReturnType<typeof undiciFetch>>) => void;
  }): Promise<unknown> {
    const startedAt = Date.now();
    const startedMs = performance.now();
    const metrics = getOperationMetrics();
    const record = (outcome: ServiceFoundryOutcome, status?: number): void => {
      metrics?.recordServiceFoundryRequest({
        operation: input.operation,
        outcome,
        statusClass: httpStatusClass(status),
        durationSeconds: elapsedSeconds(startedMs),
      });
    };
    const timeoutMs = input.timeoutMs ?? this.#httpTimeoutMs;
    const headers: Record<string, string> = {
      ...input.headers,
      accept: 'application/json',
      ...(input.accessToken !== undefined ? { authorization: `Bearer ${input.accessToken}` } : {}),
      'user-agent': TRUEFORGE_USER_AGENT,
    };
    let body: string | undefined;
    if (input.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(input.body);
    }
    let response: Awaited<ReturnType<typeof undiciFetch>>;
    try {
      response = await undiciFetch(input.url, {
        method: input.method,
        headers,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(timeoutMs),
        ...(this.#dispatcher ? { dispatcher: this.#dispatcher } : {}),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      record(timedOut ? 'timeout' : 'error');
      this.#logger.error('TrueFoundry ServiceFoundry server request failed', {
        url: input.url.href,
        method: input.method,
        durationMs: Date.now() - startedAt,
        timedOut,
        ...extractErrorLogFields(error),
      });
      throw new HTTPException(500, {
        message: timedOut
          ? `TrueFoundry ServiceFoundry server request timed out after ${String(timeoutMs / 1000)}s`
          : 'TrueFoundry ServiceFoundry server request failed',
        cause: error,
      });
    }
    this.#logger.debug('TrueFoundry ServiceFoundry server request completed', {
      url: input.url.href,
      method: input.method,
      status: response.status,
      durationMs: Date.now() - startedAt,
    });
    if (response.status === 401 || response.status === 403) {
      record('error', response.status);
      const detail = await readServiceFoundryErrorMessage(response);
      throw new HTTPException(response.status, {
        message: `TrueFoundry ServiceFoundry server rejected the request: ${detail ?? `HTTP ${String(response.status)}`}`,
      });
    }
    if (response.status === 404 && input.notFoundOk) {
      record('success', response.status);
      return undefined;
    }
    if (!response.ok) {
      record('error', response.status);
      const detail = await readServiceFoundryErrorMessage(response);
      throw new HTTPException(424, {
        message: `TrueFoundry ServiceFoundry server request failed: ${detail ?? `HTTP ${String(response.status)}`}`,
      });
    }
    input.onResponse?.(response);
    if (response.status === 204) {
      record('success', response.status);
      return undefined;
    }
    const text = await response.text();
    if (text.length === 0) {
      record('success', response.status);
      return undefined;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      record('success', response.status);
      return parsed;
    } catch (error) {
      record('error', response.status);
      this.#logger.error('TrueFoundry ServiceFoundry server returned non-JSON', {
        url: input.url.href,
        ...extractErrorLogFields(error),
        reportable_error: { error },
      });
      throw new HTTPException(424, {
        message: 'TrueFoundry ServiceFoundry server returned non-JSON',
        cause: error,
      });
    }
  }
}
