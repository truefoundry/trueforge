/**
 * Server entry point: validates config, migrates the selected database (Postgres
 * outside development), wires stores, and starts the HTTP server.
 * Any config, migration, or store error aborts startup.
 *
 * `STANDALONE=true` (default): SQLite, no Redis. `STANDALONE=false`: Postgres + Redis.
 *
 * Config is validated at import time (`./config`). Runtime startup failures
 * (migrate, Redis, listen) are caught below and exit non-zero. SQLite vs
 * Postgres store modules stay dynamic so only the active engine is loaded.
 */
import {
  configureOperationMetrics,
  configureOutboundFetches,
  configureOutboundUrlGuard,
  extractErrorLogFields,
} from '@truefoundry/trueforge-core/core';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { PACKAGE_VERSION, TRUEFORGE_USER_AGENT } from './packageVersion';
import {
  ensureLocalSandboxRootParent,
  prepareCodeModeSocketParent,
  removeCodeModeSocketParent,
} from './sandbox/localLifecycle';
import { setCachedLocalSandboxSupport } from './sandbox/localRuntime';

let configuration: typeof import('./config').default;
let isOidcConfigured: typeof import('./config').isOidcConfigured;
let isTrueFoundryModeEnabled: typeof import('./config').isTrueFoundryModeEnabled;
let isAgentRbacEnabled: typeof import('./config').isAgentRbacEnabled;
let getTrueForgeAuthMode: typeof import('./config').getTrueForgeAuthMode;
let getPublicUiBasePath: typeof import('./config').getPublicUiBasePath;
let TrueForgeAuthMode: typeof import('./config').TrueForgeAuthMode;
let serverHttpMetrics: HttpMetrics;

try {
  ({
    default: configuration,
    isOidcConfigured,
    isTrueFoundryModeEnabled,
    isAgentRbacEnabled,
    getTrueForgeAuthMode,
    getPublicUiBasePath,
    TrueForgeAuthMode,
  } = await import('./config'));
  configureOutboundUrlGuard({
    enabled: configuration.NETWORK_POLICY_ENABLED,
    allowedHosts: configuration.OUTBOUND_URL_ALLOWED_HOSTS,
    blockedHosts: configuration.OUTBOUND_URL_BLOCKED_HOSTS,
  });
  serverHttpMetrics = createHttpMetrics();
  configureOperationMetrics(createOperationMetrics(serverHttpMetrics.registry));
  configureOutboundFetches({
    outbound: {
      connectTimeoutMs: configuration.OUTBOUND_HTTP_CONNECT_TIMEOUT_MS,
      headersTimeoutMs: configuration.OUTBOUND_HTTP_HEADERS_TIMEOUT_MS,
      bodyTimeoutMs: configuration.OUTBOUND_HTTP_BODY_TIMEOUT_MS,
      maxRetries: configuration.OUTBOUND_HTTP_MAX_RETRIES,
      idempotent: true,
      metrics: { module: 'generic' },
    },
    model: {
      connectTimeoutMs: configuration.MODEL_HTTP_CONNECT_TIMEOUT_MS,
      headersTimeoutMs: configuration.MODEL_HTTP_HEADERS_TIMEOUT_MS,
      bodyTimeoutMs: configuration.MODEL_HTTP_BODY_TIMEOUT_MS,
      maxRetries: configuration.MODEL_HTTP_MAX_RETRIES,
      idempotent: true,
      userAgent: TRUEFORGE_USER_AGENT,
      metrics: { module: 'model' },
    },
    mcp: {
      connectTimeoutMs: configuration.MCP_HTTP_CONNECT_TIMEOUT_MS,
      headersTimeoutMs: configuration.MCP_HTTP_HEADERS_TIMEOUT_MS,
      bodyTimeoutMs: configuration.MCP_HTTP_BODY_TIMEOUT_MS,
      maxRetries: configuration.MCP_HTTP_MAX_RETRIES,
      idempotent: false,
      userAgent: TRUEFORGE_USER_AGENT,
      metrics: { module: 'mcp' },
    },
  });
} catch (error) {
  console.error(
    'Failed to start server: Failed to load configuration:',
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
}

import { serve } from '@hono/node-server';
import {
  CancellationReason,
  Sessions,
  type ISessionStore,
  type TurnStreamingEvent,
} from '@truefoundry/trueforge-core/agent-session';
import { RequestReplyExecutor, RequestReplyRouter, type RedisClient } from '@truefoundry/trueforge-core/request-reply';
import type { Transaction } from 'kysely';
import type { Logger } from 'winston';

import type { ListModelProviderCatalog } from './apis/catalog';
import { createServerApp } from './app';
import { AgentRoleGrantAuthorizer } from './auth/agentRoleGrantAuthorizer';
import { TrueForgeAuthorizer, type Authorizer } from './auth/authorizer';
import { createAuthenticator } from './auth/createAuthenticator';
import type { RequestContext } from './auth/identity';
import { initOidc } from './auth/oidc';
import { DecisionModelCatalog } from './catalog/DecisionModelCatalog';
import { McpCatalog } from './catalog/McpCatalog';
import { MemoryCatalog } from './catalog/MemoryCatalog';
import { ModelCatalog } from './catalog/ModelCatalog';
import { SandboxCatalog } from './catalog/SandboxCatalog';
import { SkillCatalog } from './catalog/SkillCatalog';
import { WebSearchCatalog } from './catalog/WebSearchCatalog';
import { type DistributedServerConfiguration } from './config';
import { createController } from './controller';
import { memoryIngestFromConfig } from './controller/memoryIngest';
import type { IAccessControlStore } from './db/accessControlStore';
import type { IAgentStore } from './db/agentStore';
import { applyAgentRolesFromServiceFoundryMigration } from './db/applyAgentRolesFromServiceFoundryMigration';
import type { IArtifactStore } from './db/artifactStore';
import type { IChannelStore } from './db/channelStore';
import type { IConfigurationStore } from './db/configurationStore';
import type { IDecisionModelStore } from './db/decisionModelStore';
import type { IMcpServerWithAuthStore } from './db/mcpServerStore';
import { McpServerWithAuthStore } from './db/McpServerWithAuthStore';
import type { IMemoryIngestStore } from './db/memoryIngestStore';
import type { IMemoryProviderStore } from './db/memoryProviderStore';
import type { Database as PostgresDatabase } from './db/postgres/types';
import type { ISandboxEnvironmentStore } from './db/sandboxEnvironmentStore';
import type { ISandboxProviderStore } from './db/sandboxProviderStore';
import type { IScheduleStore } from './db/scheduleStore';
import type { ISessionMetricsStore } from './db/sessionMetricsStore';
import type { ISkillStore } from './db/skillStore';
import type { Database as SqliteDatabase } from './db/sqlite/types';
import { EmptyTeamStore, type ITeamStore } from './db/teamStore';
import type { WithTransaction } from './db/transaction';
import { EmptyUserStore, type IUserStore } from './db/userStore';
import { EmptyVirtualAccountStore, type IVirtualAccountStore } from './db/virtualAccountStore';
import type { IWebSearchProviderStore } from './db/webSearchProviderStore';
import { mountFrontend } from './frontend';
import type { HttpMetrics } from './http/prometheus';
import { createHttpMetrics, setMetricsScrapeAppendix } from './http/prometheus';
import { serverTlsServeOptions } from './http/tls';
import { createServerLogger, shouldColorize } from './logger';
import type { IOAuthTokenStore } from './mcp/auth/types';
import { MemoryProviderCache, type TenantMemoryDeps } from './memory/providers';
import { createOperationMetrics } from './observability/agentMetrics';
import { startSdkMetrics } from './observability/sdkMetrics';
import {
  buildListModelProviderCatalog,
  buildResolveAgentStore,
  buildResolveMcpServerStore,
  buildResolveModelProviderStore,
  buildResolveObjectStore,
  buildResolveSkillStore,
  buildResolveTurnSkillsStore,
  createRequestStoreResolvers,
  type ResolveMcpServerStore,
  type ResolveModelProviderStore,
  type ResolveObjectStore,
  type ResolveTurnSkillsStore,
} from './resolvers';
import { ActiveTurnRegistry } from './runtime/activeTurns';
import { EventSubscriptionRegistry } from './runtime/event-subscription';
import { enableRedisOpenTelemetry, type ConnectedRedis } from './runtime/redis';
import { createStoredDecisionModelRouting } from './runtime/storedDecisionModelRouting';
import { initSentry } from './sentry';
import { printStandaloneStartupBanner } from './startupBanner';
import { createTrueFoundryModelRouting } from './truefoundry/decisionModel';
import { TrueFoundryAuthorizer } from './truefoundry/TrueFoundryAuthorizer';
import { TrueFoundryMemoryProviderStore } from './truefoundry/TrueFoundryMemoryProviderStore';
import { TrueFoundrySandboxEnvironmentStore } from './truefoundry/TrueFoundrySandboxEnvironmentStore';
import { TrueFoundrySandboxProviderStore } from './truefoundry/TrueFoundrySandboxProviderStore';
import { TrueFoundryServiceFoundryServerClient } from './truefoundry/TrueFoundryServiceFoundryServerClient';
import { TrueFoundryTeamStore } from './truefoundry/TrueFoundryTeamStore';
import { TrueFoundryUserStore } from './truefoundry/TrueFoundryUserStore';
import { TrueFoundryVirtualAccountStore } from './truefoundry/TrueFoundryVirtualAccountStore';
import { TrueFoundryWebSearchProviderStore } from './truefoundry/TrueFoundryWebSearchProviderStore';

/** Persistence + optional Redis wired for the selected topology. */
interface ServerPersistence<TTransaction> {
  accessControlStore: IAccessControlStore<TTransaction>;
  /** extra pre-resolved stores for scheduled runs */
  agentStore: IAgentStore<TTransaction>;
  artifactStore: IArtifactStore;
  destroyDb: () => Promise<void>;
  listModelProviderCatalog: ListModelProviderCatalog;
  mcpOAuthStore: IMcpServerWithAuthStore<TTransaction>;
  /** Connected Redis (client + mode) for distributed peering; undefined in standalone. */
  redis: ConnectedRedis | undefined;
  resolveAgentStore: (rc: RequestContext) => IAgentStore<TTransaction>;
  resolveMcpServerStore: ResolveMcpServerStore<TTransaction>;
  resolveModelProviderStore: ResolveModelProviderStore<TTransaction>;
  /** Object store for a tenant's artifacts; always undefined in standalone. */
  resolveObjectStore: ResolveObjectStore;
  /** Per-request store: DB git skills, or TrueFoundry registry catalog (caller JWT). */
  resolveSkillStore: (rc: RequestContext) => ISkillStore<TTransaction>;
  /** Turn skill mounts: registry (API key) or closed-set `x-tfg-skills`. */
  resolveTurnSkillsStore: ResolveTurnSkillsStore<TTransaction>;
  sandboxEnvironmentStore: ISandboxEnvironmentStore<TTransaction>;
  sandboxProviderStore: ISandboxProviderStore<TTransaction>;
  scheduleStore: IScheduleStore<TTransaction>;
  channelStore: IChannelStore<TTransaction>;
  /** One shared client for TrueFoundry store resolvers + auth; undefined when TrueFoundry mode is off. */
  serviceFoundryClient: TrueFoundryServiceFoundryServerClient | undefined;
  sessionMetricsStore: ISessionMetricsStore;
  sessionStore: ISessionStore<TTransaction>;
  tokenStore: IOAuthTokenStore<TTransaction>;
  webSearchProviderStore: IWebSearchProviderStore<TTransaction>;
  memoryProviderStore: IMemoryProviderStore<TTransaction>;
  decisionModelStore: IDecisionModelStore<TTransaction>;
  /** Stores the in-process memory-ingest loop reads; undefined where the dedicated controller owns it. */
  memoryIngest: (Omit<TenantMemoryDeps, 'providers'> & { store: IMemoryIngestStore }) | undefined;
  /** Tenant-wide feature switches; DB-backed in every mode. */
  configurationStore: IConfigurationStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
}

/** Shared ServiceFoundry HTTP client when TrueFoundry mode is on; otherwise undefined. */
function createServiceFoundryServerClient(logger: Logger): TrueFoundryServiceFoundryServerClient | undefined {
  if (!isTrueFoundryModeEnabled(configuration)) {
    return undefined;
  }
  const apiKey = configuration.TRUEFOUNDRY_API_KEY;
  if (apiKey === undefined) {
    // this is unreachable because the config validation fails if TRUEFOUNDRY_API_KEY is not set
    // we will refactor config itself later to have a truefoundry section where this will be required
    throw new Error('TRUEFOUNDRY_API_KEY is required when TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL is set.');
  }
  return new TrueFoundryServiceFoundryServerClient({
    serviceFoundryServerUrl: configuration.TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL,
    logger,
    httpTimeoutMs: configuration.TRUEFOUNDRY_SERVICEFOUNDRY_HTTP_TIMEOUT_MS,
    httpAgentTimeoutMs: configuration.TRUEFOUNDRY_SERVICEFOUNDRY_HTTP_AGENT_TIMEOUT_MS,
    tls: { enabled: configuration.TRUEFOUNDRY_MTLS_ENABLED, dir: configuration.TRUEFOUNDRY_MTLS_CERTS_DIR },
    apiKey,
  });
}

/**
 * Sandbox-provider store resolver. In TrueFoundry mode the shared env-backed store is reused;
 * otherwise the persistence store is reused as-is.
 */
function buildSandboxProviderStore(options: { persistenceStore: ISandboxProviderStore }): ISandboxProviderStore {
  const { persistenceStore } = options;
  if (isTrueFoundryModeEnabled(configuration)) {
    return new TrueFoundrySandboxProviderStore();
  }
  return persistenceStore;
}

/**
 * Sandbox environment store resolver. In TrueFoundry mode the shared env-backed store is reused;
 * otherwise the persistence store is reused as-is.
 */
function buildSandboxEnvironmentStore(options: {
  persistenceStore: ISandboxEnvironmentStore;
}): ISandboxEnvironmentStore {
  const { persistenceStore } = options;
  if (isTrueFoundryModeEnabled(configuration)) {
    // Discriminator only — full resolve validates secrets/settings used elsewhere.
    return new TrueFoundrySandboxEnvironmentStore(persistenceStore, {
      envSupported: configuration.TRUEFOUNDRY_SANDBOX_PROVIDER === 'daytona',
    });
  }
  return persistenceStore;
}

/**
 * Web search provider store resolver. In TrueFoundry mode the shared web search provider store is reused;
 * otherwise the persistence store is reused as-is.
 */
function buildWebSearchProviderStore(options: { persistenceStore: IWebSearchProviderStore }): IWebSearchProviderStore {
  const { persistenceStore } = options;
  if (isTrueFoundryModeEnabled(configuration)) {
    return new TrueFoundryWebSearchProviderStore();
  }
  return persistenceStore;
}

function buildMemoryProviderStore<TTransaction>(options: {
  persistenceStore: IMemoryProviderStore<TTransaction>;
}): IMemoryProviderStore<TTransaction> {
  const { persistenceStore } = options;
  if (isTrueFoundryModeEnabled(configuration)) {
    return new TrueFoundryMemoryProviderStore<TTransaction>();
  }
  return persistenceStore;
}

/** SQLite stores; Redis unused (executor peering disabled). */
async function createStandalonePersistence(options: {
  sqlitePath: string;
  logger: Logger;
}): Promise<ServerPersistence<Transaction<SqliteDatabase>>> {
  const { sqlitePath, logger } = options;
  await mkdir(path.dirname(sqlitePath), { recursive: true });
  const [{ createSqliteDb }, { migrateSqliteToLatest }, sqliteStores] = await Promise.all([
    import('./db/sqlite/client'),
    import('./db/migrateSqlite'),
    Promise.all([
      import('./db/sqlite/session-store/SqliteSessionStore'),
      import('./db/sqlite/session-metrics/SqliteSessionMetricsStore'),
      import('./db/sqlite/model-provider-store/SqliteModelProviderStore'),
      import('./db/sqlite/mcp-server-store/SqliteMcpServerStore'),
      import('./db/sqlite/token-store/SqliteOAuthTokenStore'),
      import('./db/sqlite/skill-store/SqliteSkillStore'),
      import('./db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore'),
      import('./db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore'),
      import('./db/sqlite/memory-provider-store/SqliteMemoryProviderStore'),
      import('./db/sqlite/decision-model-store/SqliteDecisionModelStore'),
      import('./db/sqlite/memory-ingest-store/SqliteMemoryIngestStore'),
      import('./db/sqlite/configuration-store/SqliteConfigurationStore'),
      import('./db/sqlite/agent-store/SqliteAgentStore'),
      import('./db/sqlite/schedule-store/SqliteScheduleStore'),
      import('./db/sqlite/channel-store/SqliteChannelStore'),
      import('./db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore'),
      import('./db/sqlite/access-control-store/SqliteAccessControlStore'),
      import('./db/sqlite/artifact-store/SqliteArtifactStore'),
    ]),
  ]);
  const [
    { SqliteSessionStore },
    { SqliteSessionMetricsStore },
    { SqliteModelProviderStore },
    { SqliteMcpServerStore },
    { SqliteOAuthTokenStore },
    { SqliteSkillStore },
    { SqliteSandboxProviderStore },
    { SqliteWebSearchProviderStore },
    { SqliteMemoryProviderStore },
    { SqliteDecisionModelStore },
    { SqliteMemoryIngestStore },
    { SqliteConfigurationStore },
    { SqliteAgentStore },
    { SqliteScheduleStore },
    { SqliteChannelStore },
    { SqliteSandboxEnvironmentStore },
    { SqliteAccessControlStore },
    { SqliteArtifactStore },
  ] = sqliteStores;

  const db = createSqliteDb(sqlitePath);
  await migrateSqliteToLatest(db);
  logger.info(`Standalone mode: sqlite at ${sqlitePath}`);
  logger.info('Standalone mode: executor peering disabled and Redis unused');

  const tokenStore = new SqliteOAuthTokenStore(db);
  const agentStore = new SqliteAgentStore(db);
  const modelProviderStore = new SqliteModelProviderStore(db);
  const mcpPersistenceStore = new SqliteMcpServerStore(db);
  const mcpServerStore = new McpServerWithAuthStore({
    store: mcpPersistenceStore,
    tokenStore,
    clientName: configuration.MCP_DCR_OAUTH_CLIENT_NAME,
  });
  const skillStore = new SqliteSkillStore(db);
  const sandboxProviderStore = buildSandboxProviderStore({
    persistenceStore: new SqliteSandboxProviderStore(db),
  });
  const sandboxEnvironmentStore = buildSandboxEnvironmentStore({
    persistenceStore: new SqliteSandboxEnvironmentStore(db),
  });
  const webSearchProviderStore = buildWebSearchProviderStore({
    persistenceStore: new SqliteWebSearchProviderStore(db),
  });
  const memoryProviderStore = buildMemoryProviderStore({
    persistenceStore: new SqliteMemoryProviderStore(db),
  });
  const decisionModelStore = new SqliteDecisionModelStore(db);
  const configurationStore = new SqliteConfigurationStore(db);
  return {
    accessControlStore: new SqliteAccessControlStore(db),
    agentStore,
    artifactStore: new SqliteArtifactStore(db),
    destroyDb: () => db.destroy(),
    listModelProviderCatalog: buildListModelProviderCatalog({
      modelCatalog: ModelCatalog.load(),
      persistenceStore: modelProviderStore,
      client: undefined,
      logger,
    }),
    mcpOAuthStore: mcpServerStore,
    redis: undefined,
    resolveAgentStore: () => agentStore,
    resolveMcpServerStore: buildResolveMcpServerStore({
      persistenceStore: mcpPersistenceStore,
      tokenStore,
      client: undefined,
      logger,
    }),
    resolveModelProviderStore: () => modelProviderStore,
    // TODO: use a local object store.
    resolveObjectStore: () => undefined,
    resolveSkillStore: () => skillStore,
    resolveTurnSkillsStore: buildResolveTurnSkillsStore({
      persistenceStore: skillStore,
      client: undefined,
    }),
    sandboxEnvironmentStore,
    sandboxProviderStore,
    scheduleStore: new SqliteScheduleStore(db),
    channelStore: new SqliteChannelStore(db),
    serviceFoundryClient: undefined,
    sessionMetricsStore: new SqliteSessionMetricsStore(db),
    sessionStore: new SqliteSessionStore(db),
    tokenStore,
    webSearchProviderStore,
    memoryProviderStore,
    decisionModelStore,
    memoryIngest: { store: new SqliteMemoryIngestStore(db), memoryProviderStore, configurationStore },
    configurationStore,
    withTransaction: callback => db.transaction().execute(callback),
  };
}

/** Postgres stores + Redis for executor peering. */
async function createDistributedPersistence(options: {
  configuration: DistributedServerConfiguration;
  logger: Logger;
}): Promise<ServerPersistence<Transaction<PostgresDatabase>>> {
  const { configuration, logger } = options;
  const {
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: databaseSsl,
    DATABASE_POOL_MAX: databasePoolMax,
    POSTGRES_STATEMENT_TIMEOUT_MS: statementTimeoutMs,
    POSTGRES_MIGRATION_STATEMENT_TIMEOUT_MS: migrationStatementTimeoutMs,
    POSTGRES_IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS: idleInTransactionSessionTimeoutMs,
    REDIS_CONNECTION: redisConnection,
    REDIS_CONNECT_TIMEOUT_MS: redisConnectTimeoutMs,
    REDIS_PING_INTERVAL_MS: redisPingIntervalMs,
    REDIS_TLS_ENABLED: redisTlsEnabled,
    REDIS_TLS_CA_CERT: redisTlsCaCert,
    REDIS_TLS_REJECT_UNAUTHORIZED: redisTlsRejectUnauthorized,
    REDIS_TLS_SERVERNAME: redisTlsServerName,
    REDIS_TLS_CERT: redisTlsCert,
    REDIS_TLS_KEY: redisTlsKey,
    REDIS_TLS_KEY_PASSPHRASE: redisTlsKeyPassphrase,
    EXECUTOR_ID: executorId,
  } = configuration;

  const [{ createDb }, migratePostgres, { connectRedis }, postgresStores] = await Promise.all([
    import('./db/postgres/client'),
    import('./db/migratePostgres'),
    import('./runtime/redis'),
    Promise.all([
      import('./db/postgres/session-store/PostgresSessionStore'),
      import('./db/postgres/session-metrics/PostgresSessionMetricsStore'),
      import('./db/postgres/model-provider-store/PostgresModelProviderStore'),
      import('./db/postgres/mcp-server-store/PostgresMcpServerStore'),
      import('./db/postgres/token-store/PostgresOAuthTokenStore'),
      import('./db/postgres/skill-store/PostgresSkillStore'),
      import('./db/postgres/sandbox-provider-store/PostgresSandboxProviderStore'),
      import('./db/postgres/web-search-provider-store/PostgresWebSearchProviderStore'),
      import('./db/postgres/memory-provider-store/PostgresMemoryProviderStore'),
      import('./db/postgres/decision-model-store/PostgresDecisionModelStore'),
      import('./db/postgres/configuration-store/PostgresConfigurationStore'),
      import('./db/postgres/agent-store/PostgresAgentStore'),
      import('./db/postgres/schedule-store/PostgresScheduleStore'),
      import('./db/postgres/channel-store/PostgresChannelStore'),
      import('./db/postgres/sandbox-environment-store/PostgresSandboxEnvironmentStore'),
      import('./db/postgres/access-control-store/PostgresAccessControlStore'),
      import('./db/postgres/artifact-store/PostgresArtifactStore'),
    ]),
  ]);
  const [
    { PostgresSessionStore },
    { PostgresSessionMetricsStore },
    { PostgresModelProviderStore },
    { PostgresMcpServerStore },
    { PostgresOAuthTokenStore },
    { PostgresSkillStore },
    { PostgresSandboxProviderStore },
    { PostgresWebSearchProviderStore },
    { PostgresMemoryProviderStore },
    { PostgresDecisionModelStore },
    { PostgresConfigurationStore },
    { PostgresAgentStore },
    { PostgresScheduleStore },
    { PostgresChannelStore },
    { PostgresSandboxEnvironmentStore },
    { PostgresAccessControlStore },
    { PostgresArtifactStore },
  ] = postgresStores;

  const serviceFoundryClient = createServiceFoundryServerClient(logger);
  logger.info('Connecting to Postgres');
  const db = createDb({
    connectionString: databaseUrl,
    poolMax: databasePoolMax,
    statementTimeoutMs,
    idleInTransactionSessionTimeoutMs,
    ssl: databaseSsl,
  });
  let pendingMigrations: string[] = [];
  if (configuration.NODE_ENV === 'development') {
    const pending = await migratePostgres.listPendingMigrations(db);
    pendingMigrations = pending;
    if (pending.length > 0) {
      logger.warn(
        `Development mode: ${String(pending.length)} pending Postgres migration(s) not applied ` +
          `(${pending.join(', ')}). Run \`pnpm migrate\` against this database if intended.`,
      );
    }
  } else {
    const migrationDb = createDb({
      connectionString: databaseUrl,
      poolMax: databasePoolMax,
      statementTimeoutMs: migrationStatementTimeoutMs,
      idleInTransactionSessionTimeoutMs,
      ssl: databaseSsl,
    });
    try {
      await migratePostgres.migrateToLatest(migrationDb);
    } finally {
      await migrationDb.destroy();
    }
  }
  // Needs the `roles_migrated_at` column, which a development server only has once `pnpm migrate` ran.
  if (configuration.AGENT_RBAC_ENABLED && serviceFoundryClient !== undefined && pendingMigrations.length === 0) {
    await applyAgentRolesFromServiceFoundryMigration({
      agentStore: new PostgresAgentStore(db),
      accessControlStore: new PostgresAccessControlStore(db),
      withTransaction: callback => db.transaction().execute(callback),
      client: serviceFoundryClient,
    });
  }
  logger.info(`Executor id: ${executorId}`);
  if (redisConnection === undefined) {
    throw new Error(
      'Set exactly one Redis transport for the server when STANDALONE=false: REDIS_URL, REDIS_HOST, or ' +
        'REDIS_SENTINEL_ENABLED with REDIS_SENTINEL_NODES and REDIS_SENTINEL_MASTER_NAME.',
    );
  }
  const tokenStore = new PostgresOAuthTokenStore(db);
  const agentStore = new PostgresAgentStore(db);
  const modelProviderStore = new PostgresModelProviderStore(db);
  const mcpServerStore = new PostgresMcpServerStore(db);
  const mcpServerWithAuthStore = new McpServerWithAuthStore({
    store: mcpServerStore,
    tokenStore,
    clientName: configuration.MCP_DCR_OAUTH_CLIENT_NAME,
  });
  const skillStore = new PostgresSkillStore(db);
  const sandboxProviderStore = buildSandboxProviderStore({
    persistenceStore: new PostgresSandboxProviderStore(db),
  });
  const sandboxEnvironmentStore = buildSandboxEnvironmentStore({
    persistenceStore: new PostgresSandboxEnvironmentStore(db),
  });
  const webSearchProviderStore = buildWebSearchProviderStore({
    persistenceStore: new PostgresWebSearchProviderStore(db),
  });
  const memoryProviderStore = buildMemoryProviderStore({
    persistenceStore: new PostgresMemoryProviderStore(db),
  });
  const decisionModelStore = new PostgresDecisionModelStore(db);
  const configurationStore = new PostgresConfigurationStore(db);
  const resolveModelProviderStore = buildResolveModelProviderStore({
    persistenceStore: modelProviderStore,
    client: serviceFoundryClient,
    logger,
  });
  const resolveMcpServerStore = buildResolveMcpServerStore({
    persistenceStore: mcpServerStore,
    tokenStore,
    client: serviceFoundryClient,
    logger,
  });
  const resolveSkillStore = buildResolveSkillStore({
    persistenceStore: skillStore,
    client: serviceFoundryClient,
  });
  const resolveAgentStore = buildResolveAgentStore({
    persistenceStore: agentStore,
    db,
    client: serviceFoundryClient,
    logger,
  });
  const resolveTurnSkillsStore = buildResolveTurnSkillsStore({
    persistenceStore: skillStore,
    client: serviceFoundryClient,
  });
  return {
    accessControlStore: new PostgresAccessControlStore(db),
    agentStore,
    artifactStore: new PostgresArtifactStore(db),
    destroyDb: () => db.destroy(),
    listModelProviderCatalog: buildListModelProviderCatalog({
      modelCatalog: ModelCatalog.load(),
      persistenceStore: modelProviderStore,
      client: serviceFoundryClient,
      logger,
    }),
    mcpOAuthStore: mcpServerWithAuthStore,
    redis: await connectRedis({
      connection: redisConnection,
      connectTimeoutMs: redisConnectTimeoutMs,
      pingIntervalMs: redisPingIntervalMs,
      logger,
      tls: {
        enabled: redisTlsEnabled,
        caCert: redisTlsCaCert,
        rejectUnauthorized: redisTlsRejectUnauthorized,
        serverName: redisTlsServerName,
        cert: redisTlsCert,
        key: redisTlsKey,
        keyPassphrase: redisTlsKeyPassphrase,
      },
    }),
    resolveAgentStore,
    resolveMcpServerStore,
    resolveModelProviderStore,
    resolveObjectStore: buildResolveObjectStore({ objectStoreConfig: configuration.OBJECT_STORE }),
    resolveSkillStore,
    resolveTurnSkillsStore,
    sandboxEnvironmentStore,
    sandboxProviderStore,
    scheduleStore: new PostgresScheduleStore(db),
    channelStore: new PostgresChannelStore(db),
    serviceFoundryClient,
    sessionMetricsStore: new PostgresSessionMetricsStore(db),
    sessionStore: new PostgresSessionStore(db),
    tokenStore,
    webSearchProviderStore,
    memoryProviderStore,
    decisionModelStore,
    // Dedicated controller owns ingest when not standalone.
    memoryIngest: undefined,
    configurationStore,
    withTransaction: callback => db.transaction().execute(callback),
  };
}

/** Keeps `TTransaction` concrete when wiring a single persistence topology into the app. */
async function createServerRuntime<TTransaction>(persistence: ServerPersistence<TTransaction>, logger: Logger) {
  const {
    accessControlStore,
    agentStore,
    artifactStore,
    destroyDb,
    mcpOAuthStore,
    redis,
    sandboxEnvironmentStore,
    sandboxProviderStore,
    scheduleStore,
    channelStore,
    serviceFoundryClient,
    sessionMetricsStore,
    sessionStore,
    tokenStore,
    webSearchProviderStore,
    memoryProviderStore,
    decisionModelStore,
    memoryIngest,
    configurationStore,
    withTransaction,
  } = persistence;

  const memoryProviders = new MemoryProviderCache({ logger });
  const resolveModelRouting = isTrueFoundryModeEnabled(configuration)
    ? await createTrueFoundryModelRouting({ client: serviceFoundryClient })
    : createStoredDecisionModelRouting({ decisionModelStore });

  const activeTurns = new ActiveTurnRegistry<TTransaction>({
    pausedKeepaliveMs: configuration.TURN_PAUSED_KEEPALIVE_SECONDS * 1000,
    lockAcquireTimeoutMs: configuration.TURN_LOCK_ACQUIRE_TIMEOUT_MS,
    logger,
  });
  const requestReplyRouter = new RequestReplyRouter();
  const eventSubscriptions = new EventSubscriptionRegistry<TurnStreamingEvent>(redis?.client);
  const sessions = new Sessions({ sessionStore });

  const oidc = isOidcConfigured(configuration) ? configuration.OIDC : undefined;
  if (oidc) {
    logger.info('Auth is enabled', { issuer: oidc.OIDC_ISSUER_URL });
  } else {
    logger.warn('Auth is disabled; browser login is off');
  }
  const oidcClient = await initOidc(oidc);

  let authenticator;
  let authorizer: Authorizer;
  let teamStore: ITeamStore;
  let userStore: IUserStore;
  let virtualAccountStore: IVirtualAccountStore;
  const mode = getTrueForgeAuthMode(configuration);
  if (mode === TrueForgeAuthMode.TrueFoundry) {
    if (serviceFoundryClient === undefined || !isTrueFoundryModeEnabled(configuration)) {
      throw new Error('TrueFoundry mode requires TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL');
    }
    authenticator = createAuthenticator({
      mode: TrueForgeAuthMode.TrueFoundry,
      serviceFoundryClient,
      clientIpHeader: configuration.TRUEFOUNDRY_CLIENT_IP_HEADER,
    });
    authorizer = new TrueFoundryAuthorizer(serviceFoundryClient);
    teamStore = new TrueFoundryTeamStore(serviceFoundryClient);
    userStore = new TrueFoundryUserStore(serviceFoundryClient);
    virtualAccountStore = new TrueFoundryVirtualAccountStore(serviceFoundryClient);
  } else if (mode === TrueForgeAuthMode.Oidc) {
    authenticator = createAuthenticator({ mode: TrueForgeAuthMode.Oidc });
    authorizer = new TrueForgeAuthorizer();
    teamStore = new EmptyTeamStore();
    userStore = new EmptyUserStore();
    virtualAccountStore = new EmptyVirtualAccountStore();
  } else {
    authenticator = createAuthenticator({ mode: TrueForgeAuthMode.Standalone });
    authorizer = new TrueForgeAuthorizer();
    teamStore = new EmptyTeamStore();
    userStore = new EmptyUserStore();
    virtualAccountStore = new EmptyVirtualAccountStore();
  }

  if (isAgentRbacEnabled(configuration)) {
    authorizer = new AgentRoleGrantAuthorizer({ inner: authorizer, accessControlStore, teamStore, sessionStore });
  }

  // Standalone owns the control loops in-process; they hand off via HTTP loopback
  // (same transport as the dedicated controller in distributed mode).
  const controller = configuration.STANDALONE
    ? createController({
        scheduleStore,
        withTransaction,
        logger,
        memory:
          memoryIngest === undefined
            ? undefined
            : memoryIngestFromConfig({
                config: configuration,
                store: memoryIngest.store,
                tenantMemory: { ...memoryIngest, providers: memoryProviders },
              }),
      })
    : undefined;

  const {
    resolveMcpServerStore,
    resolveModelProviderStore,
    resolveSkillStore,
    resolveTurnExecutionStores,
    resolveTurnSkillsStore,
  } = createRequestStoreResolvers({
    isTrueFoundryMode: isTrueFoundryModeEnabled(configuration),
    mcpOAuthStore,
    resolveAgentStore: persistence.resolveAgentStore,
    resolveMcpServerStore: persistence.resolveMcpServerStore,
    resolveModelProviderStore: persistence.resolveModelProviderStore,
    resolveSkillStore: persistence.resolveSkillStore,
    resolveTurnSkillsStore: persistence.resolveTurnSkillsStore,
    sandboxProviderStore,
    webSearchProviderStore,
    memoryProviderStore,
    configurationStore,
    memoryProviders,
  });
  const app = createServerApp({
    accessControlStore,
    activeTurns,
    agentStore,
    artifactStore,
    authenticator,
    authorizer,
    resolveModelRouting,
    eventSubscriptions,
    logger,
    mcpCatalog: McpCatalog.load(),
    listModelProviderCatalog: persistence.listModelProviderCatalog,
    oidcClient,
    redis: redis?.client,
    requestReplyRouter,
    resolveAgentStore: persistence.resolveAgentStore,
    resolveMcpServerStore,
    resolveModelProviderStore,
    resolveObjectStore: persistence.resolveObjectStore,
    resolveSkillStore,
    resolveTurnExecutionStores,
    resolveTurnSkillsStore,
    sandboxCatalog: SandboxCatalog.load(),
    sandboxEnvironmentStore,
    sandboxProviderStore,
    scheduleStore,
    channelStore,
    sessionMetricsStore,
    sessions,
    sessionStore,
    skillCatalog: SkillCatalog.load(),
    teamStore,
    tokenStore,
    userStore,
    virtualAccountStore,
    webSearchCatalog: WebSearchCatalog.load(),
    webSearchProviderStore,
    memoryCatalog: MemoryCatalog.load(),
    decisionModelCatalog: DecisionModelCatalog.load(),
    decisionModelStore,
    memoryProviderStore,
    memoryProviders,
    configurationStore,
    withTransaction,
    httpMetrics: serverHttpMetrics,
  });

  return { activeTurns, app, controller, destroyDb, redis, requestReplyRouter };
}

try {
  const logger = createServerLogger({
    level: configuration.LOG_LEVEL,
    standalone: configuration.STANDALONE,
  });

  await initSentry(configuration, logger, { tags: { component: 'server' } });
  setMetricsScrapeAppendix({
    scrape: startSdkMetrics(),
    onError(error) {
      logger.error('SDK metrics scrape failed', extractErrorLogFields(error));
    },
  });
  enableRedisOpenTelemetry();

  if (configuration.STANDALONE) {
    printStandaloneStartupBanner({ version: PACKAGE_VERSION, color: shouldColorize() });
    await prepareCodeModeSocketParent({ path: configuration.CODE_MODE_SOCKET_PARENT, logger });
    await ensureLocalSandboxRootParent(configuration.LOCAL_SANDBOX_ROOT_PARENT);
    const { LocalSandboxProvider } = await import('./sandbox/local/provider/LocalSandboxProvider');
    const support = await LocalSandboxProvider.isSupported({
      codeModeSocketParentPath: configuration.CODE_MODE_SOCKET_PARENT,
    });
    setCachedLocalSandboxSupport(support);
    if (support.supported) {
      logger.info('Local sandbox fallback is available', {
        platform: support.platform,
        shell: support.shell,
        python: support.python,
      });
    } else {
      logger.warn('Local sandbox fallback is unavailable', {
        reason: support.reason,
        ...(support.platform === undefined ? {} : { platform: support.platform }),
        ...(support.attempts === undefined ? {} : { attempts: support.attempts }),
      });
    }
  } else {
    logger.info('TrueForge starting', { mode: 'distributed' });
  }

  const { activeTurns, app, controller, destroyDb, redis, requestReplyRouter } = configuration.STANDALONE
    ? await createServerRuntime(
        await createStandalonePersistence({ sqlitePath: configuration.SQLITE_PATH, logger }),
        logger,
      )
    : await createServerRuntime(await createDistributedPersistence({ configuration, logger }), logger);

  if (
    mountFrontend(app, {
      dir: configuration.FRONTEND_DIR,
      uiBasePath: getPublicUiBasePath(),
    })
  ) {
    logger.info(`Serving frontend from ${configuration.FRONTEND_DIR}`);
  } else {
    logger.warn(
      `No frontend build at ${configuration.FRONTEND_DIR}: serving the API only. ` +
        'Run `pnpm --filter frontend build` (and copy via build:frontend-assets) to serve the UI, or `pnpm standalone:dev` / `pnpm dev` for Vite.',
    );
  }

  // After createServerApp so every request-reply route is registered before
  // the executor starts consuming messages. Standalone Redis needs a dedicated
  // subscriber connection (a subscribed client cannot issue normal commands);
  // Sentinel owns pub/sub on the shared client. Connect before init() so init()
  // awaits the initial subscribe + heartbeat — the replica is reachable for
  // peering before the HTTP server starts.
  let requestReplySubscriber: RedisClient | undefined;
  let requestReplyExecutor: RequestReplyExecutor | undefined;
  if (redis) {
    if (redis.mode !== 'sentinel') {
      requestReplySubscriber = redis.client.duplicate();
      requestReplySubscriber.on('error', (error: Error) => {
        logger.error('[RedisSubscriber] Client error', {
          ...extractErrorLogFields(error),
          reportable_error: { error },
        });
      });
      await requestReplySubscriber.connect();
    } else {
      requestReplySubscriber = redis.client;
    }
    requestReplyExecutor = new RequestReplyExecutor({
      executorId: configuration.EXECUTOR_ID,
      redis: redis.client,
      subscriberClient: requestReplySubscriber,
      requestHandler: requestReplyRouter.createRequestHandler(),
      logger,
      options: {
        heartbeatIntervalMs: configuration.REDIS_REQUEST_REPLY_HEARTBEAT_INTERVAL_MS,
        replyTtlMs: configuration.REDIS_REQUEST_REPLY_REPLY_TTL_MS,
      },
    });
    await requestReplyExecutor.init();
  }

  const tlsServe = serverTlsServeOptions({
    enabled: !configuration.STANDALONE && configuration.MTLS_ENABLED,
    dir: configuration.MTLS_CERTS_DIR,
  });
  const serverConfig = {
    ...(tlsServe !== undefined ? { createServer: tlsServe.createServer } : {}),
    serverOptions: {
      ...tlsServe?.serverOptions,
      maxHeaderSize: configuration.MAX_HTTP_HEADER_SIZE_BYTES,
    },
  };
  const server = serve(
    {
      fetch: app.fetch,
      port: configuration.PORT,
      hostname: configuration.HOST,
      ...serverConfig,
    },
    info => {
      const scheme = tlsServe !== undefined ? 'https' : 'http';
      logger.info(
        `Agent server listening on ${scheme}://${configuration.HOST}:${String(info.port)} (docs at /api/v1/docs)`,
      );
      // The controller calls this server over HTTP(S).
      controller?.start();
    },
  );

  server.on('error', (error: unknown) => {
    console.error('Failed to start server:', error instanceof Error ? error.message : error);
    process.exit(1);
  });

  // Graceful drain is the safe default for built and direct execution.
  // Development watch mode opts out so tsx can restart without waiting for a drain.
  if (configuration.NODE_ENV !== 'development') {
    let shuttingDown = false;
    const shutdown = async (signal: NodeJS.Signals) => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      logger.info(`Received ${signal}, draining connections before shutdown`);

      // Arm at the start of each shutdown; unref so this timer alone cannot keep the process alive.
      setTimeout(() => {
        logger.warn(`Drain timed out after ${String(configuration.GRACEFUL_TIMEOUT_SECONDS)}s, exiting`, {
          reportable_error: {
            error: new Error(`Drain timed out after ${String(configuration.GRACEFUL_TIMEOUT_SECONDS)}s, exiting`),
          },
        });
        process.exit(1);
      }, configuration.GRACEFUL_TIMEOUT_SECONDS * 1000).unref();

      const closed = new Promise<void>(resolve => {
        server.close(() => {
          resolve();
        });
      });

      // Stop the control loops before draining; anything they already started drains
      // with every other turn below.
      await controller?.stop();

      // Sets the registry's shutdown reason immediately so late track() (in-flight create-turn still
      // inside session.createTurn) aborts as Abandoned; then drains the registry. await
      // closed covers the gap where the registry is empty before that late track().
      await activeTurns.shutdownAndWait(CancellationReason.Abandoned);
      await closed;
      // Stop serving peer requests (waits for in-flight replies), then close
      // Redis clients (Set dedupes when Sentinel shares one client for pub/sub).
      await requestReplyExecutor?.drain();
      const redisClients = new Set<RedisClient>();
      if (requestReplySubscriber !== undefined) {
        redisClients.add(requestReplySubscriber);
      }
      if (redis !== undefined) {
        redisClients.add(redis.client);
      }
      for (const client of redisClients) {
        await client.close().catch((error: unknown) => {
          logger.warn('[Redis] Error closing client during shutdown', extractErrorLogFields(error));
        });
      }
      if (configuration.STANDALONE) {
        await removeCodeModeSocketParent(configuration.CODE_MODE_SOCKET_PARENT).catch((error: unknown) => {
          logger.warn('Error removing Code Mode socket parent during shutdown', extractErrorLogFields(error));
        });
      }
      await destroyDb();
      process.exit(0);
    };
    process.on('SIGTERM', signal => {
      void shutdown(signal);
    });
    process.on('SIGINT', signal => {
      void shutdown(signal);
    });
  }
} catch (error) {
  console.error('Failed to start server:', error instanceof Error ? error.message : error);
  process.exit(1);
}
