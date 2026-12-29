/**
 * Writes the server's OpenAPI document to `.github/fern/openapi/openapi.json`
 * (Fern) and `docs/openapi.json` (Mintlify). Both copies must stay identical;
 * CI's Generate SDK workflow commits both after this script runs.
 *
 * The real app is built in-process and asked for its document, so the committed
 * spec cannot drift from what the server serves. Nothing listens or dials out:
 * `.env.test` supplies dummy connection strings.
 */
import type { TurnStreamingEvent } from '@truefoundry/trueforge-core/agent-session';
import { Sessions } from '@truefoundry/trueforge-core/agent-session';
import { RequestReplyRouter } from '@truefoundry/trueforge-core/request-reply';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import winston from 'winston';
import { buildOpenApiDocument, createServerApp } from '../src/app';
import { TrueForgeAuthorizer } from '../src/auth/authorizer';
import { StandaloneAuthenticator } from '../src/auth/standaloneAuthenticator';
import { DecisionModelCatalog } from '../src/catalog/DecisionModelCatalog';
import { McpCatalog } from '../src/catalog/McpCatalog';
import { MemoryCatalog } from '../src/catalog/MemoryCatalog';
import { SandboxCatalog } from '../src/catalog/SandboxCatalog';
import { SkillCatalog } from '../src/catalog/SkillCatalog';
import { WebSearchCatalog } from '../src/catalog/WebSearchCatalog';
import configuration from '../src/config';
import { McpServerWithAuthStore } from '../src/db/McpServerWithAuthStore';
import { SqliteAccessControlStore } from '../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteAgentStore } from '../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteArtifactStore } from '../src/db/sqlite/artifact-store/SqliteArtifactStore';
import { SqliteChannelStore } from '../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteDecisionModelStore } from '../src/db/sqlite/decision-model-store/SqliteDecisionModelStore';
import { SqliteFileStore } from '../src/db/sqlite/file-store/SqliteFileStore';
import { SqliteMcpServerStore } from '../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteMemoryProviderStore } from '../src/db/sqlite/memory-provider-store/SqliteMemoryProviderStore';
import { SqliteModelProviderStore } from '../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxEnvironmentStore } from '../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteScheduleStore } from '../src/db/sqlite/schedule-store/SqliteScheduleStore';
import { SqliteSessionMetricsStore } from '../src/db/sqlite/session-metrics/SqliteSessionMetricsStore';
import { SqliteSessionStore } from '../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSkillStore } from '../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteOAuthTokenStore } from '../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import { SqliteWebSearchProviderStore } from '../src/db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore';
import { EmptyTeamStore } from '../src/db/teamStore';
import { EmptyUserStore } from '../src/db/userStore';
import { EmptyVirtualAccountStore } from '../src/db/virtualAccountStore';
import { createHttpMetrics } from '../src/http/prometheus';
import { MemoryProviderCache } from '../src/memory/providers';
import { ActiveTurnRegistry } from '../src/runtime/activeTurns';
import { EventSubscriptionRegistry } from '../src/runtime/event-subscription';
import { createStoredDecisionModelRouting } from '../src/runtime/storedDecisionModelRouting';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Sorts object keys so the committed document depends only on the API, not on
 * the order Zod happened to register schemas in. Arrays keep their order, since
 * position carries meaning in `required`, `enum` and `anyOf`.
 */
function canonicalise(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalise);
  }
  if (!isRecord(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map(key => [key, canonicalise(value[key])]),
  );
}

// Unconnected stand-ins suffice: route registration never reads a dependency.
const db = createSqliteDb(':memory:');
const sessionStore = new SqliteSessionStore(db);
const tokenStore = new SqliteOAuthTokenStore(db);
const agentStore = new SqliteAgentStore(db);
const sandboxEnvironmentStore = new SqliteSandboxEnvironmentStore(db);
const skillStore = new SqliteSkillStore(db);
const sandboxProviderStore = new SqliteSandboxProviderStore(db);
const webSearchProviderStore = new SqliteWebSearchProviderStore(db);
const memoryProviderStore = new SqliteMemoryProviderStore(db);
const decisionModelStore = new SqliteDecisionModelStore(db);
const configurationStore = new SqliteConfigurationStore(db);
// HTTP middleware needs a registry. Document generation does not scrape it.
const httpMetrics = createHttpMetrics();
const app = createServerApp({
  listModelProviderCatalog: () => Promise.resolve([]),
  mcpCatalog: McpCatalog.load(),
  skillCatalog: SkillCatalog.load(),
  sandboxCatalog: SandboxCatalog.load(),
  webSearchCatalog: WebSearchCatalog.load(),
  memoryCatalog: MemoryCatalog.load(),
  decisionModelCatalog: DecisionModelCatalog.load(),
  resolveModelRouting: createStoredDecisionModelRouting({ decisionModelStore }),
  resolveModelProviderStore: () => new SqliteModelProviderStore(db),
  resolveObjectStore: () => undefined,
  resolveMcpServerStore: () =>
    new McpServerWithAuthStore({
      store: new SqliteMcpServerStore(db),
      tokenStore,
      clientName: configuration.MCP_DCR_OAUTH_CLIENT_NAME,
    }),
  resolveSkillStore: () => skillStore,
  resolveTurnSkillsStore: () => skillStore,
  resolveAgentStore: () => agentStore,
  agentStore,
  sandboxEnvironmentStore,
  sandboxProviderStore,
  webSearchProviderStore,
  decisionModelStore,
  memoryProviderStore,
  memoryProviders: new MemoryProviderCache({ logger: winston.createLogger({ silent: true }) }),
  configurationStore,
  withTransaction: callback => db.transaction().execute(callback),
  scheduleStore: new SqliteScheduleStore(db),
  channelStore: new SqliteChannelStore(db),
  artifactStore: new SqliteArtifactStore(db),
  fileStore: new SqliteFileStore(db),
  tokenStore,
  sessionStore,
  accessControlStore: new SqliteAccessControlStore(db),
  sessionMetricsStore: new SqliteSessionMetricsStore(db),
  teamStore: new EmptyTeamStore(),
  userStore: new EmptyUserStore(),
  virtualAccountStore: new EmptyVirtualAccountStore(),
  sessions: new Sessions({ sessionStore }),
  activeTurns: new ActiveTurnRegistry({ logger: winston.createLogger({ silent: true }) }),
  requestReplyRouter: new RequestReplyRouter(),
  resolveTurnExecutionStores: () => Promise.reject(new Error('turn stores are not used while writing OpenAPI')),
  eventSubscriptions: new EventSubscriptionRegistry<TurnStreamingEvent>(undefined),
  logger: winston.createLogger({ silent: true }),
  oidcClient: undefined,
  authenticator: new StandaloneAuthenticator(),
  authorizer: new TrueForgeAuthorizer(),
  httpMetrics,
});

// Runtime apps only advertise BearerAuth when OIDC is configured. The committed
// Fern OpenAPI still documents optional Bearer so the SDK keeps `token` support
// (`buildOpenApiDocument` registers the scheme when authEnabled).
const document = buildOpenApiDocument(app, { authEnabled: true });
const sdkOutputPath = path.join(import.meta.dirname, '../../../.github/fern/openapi/openapi.json');
mkdirSync(path.dirname(sdkOutputPath), { recursive: true });
writeFileSync(sdkOutputPath, `${JSON.stringify(canonicalise(document), null, 2)}\n`);
console.log(`Wrote ${String(Object.keys(document.paths ?? {}).length)} paths to ${sdkOutputPath}`);

// Mintlify cannot consume the Fern path; keep a second identical copy for docs.
const docsOutputPath = path.join(import.meta.dirname, '../../../docs/openapi.json');
mkdirSync(path.dirname(docsOutputPath), { recursive: true });
writeFileSync(docsOutputPath, `${JSON.stringify(canonicalise(document), null, 2)}\n`);
console.log(`Wrote ${String(Object.keys(document.paths ?? {}).length)} paths to ${docsOutputPath}`);
