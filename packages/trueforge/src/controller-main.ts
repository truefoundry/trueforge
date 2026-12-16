/**
 * Controller entry point (`dist/controller-main.js`).
 *
 * Runs the periodic control loops (schedule dispatch, memory ingestion, …) as a dedicated,
 * single-replica process for distributed mode (`STANDALONE=false`). The controller
 * must run in exactly ONE process per database (see `controller/Controller.ts`);
 * in standalone mode the server process already owns it (HTTP loopback to itself), so this
 * entry refuses to start there.
 *
 * Migrations are owned by the server (`main.ts`). This process only connects to the
 * already-migrated database; the loops have per-pass error boundaries, so they retry
 * each tick until the schema is present. The loops call the server over HTTP(S) at
 * `SERVER_URL` (mutual TLS when `MTLS_ENABLED`), so no Redis peering is wired here.
 */
import configuration, { isTrueFoundryModeEnabled } from './config';
import { runController } from './controller';
import { memoryIngestFromConfig } from './controller/memoryIngest';
import { createDb } from './db/postgres/client';
import { PostgresConfigurationStore } from './db/postgres/configuration-store/PostgresConfigurationStore';
import { PostgresMemoryIngestStore } from './db/postgres/memory-ingest-store/PostgresMemoryIngestStore';
import { PostgresMemoryProviderStore } from './db/postgres/memory-provider-store/PostgresMemoryProviderStore';
import { PostgresScheduleStore } from './db/postgres/schedule-store/PostgresScheduleStore';
import { createControllerLogger } from './logger';
import { MemoryProviderCache } from './memory/providers';
import { initSentry } from './sentry';
import { TrueFoundryMemoryProviderStore } from './truefoundry/TrueFoundryMemoryProviderStore';

try {
  const logger = createControllerLogger({
    level: configuration.LOG_LEVEL,
    standalone: configuration.STANDALONE,
  });

  await initSentry(configuration, logger, { tags: { component: 'controller' } });

  if (configuration.STANDALONE) {
    // Not an error: in standalone the server process owns the controller in-process, so a
    // dedicated controller has nothing to do. Exit cleanly (e.g. `pnpm standalone:dev` also
    // starts this script). Run with STANDALONE=false to use it as a dedicated process.
    logger.warn('Standalone mode (STANDALONE=true): the server runs the controller in-process; nothing to do here.');
    process.exit(0);
  }

  logger.info('Connecting to Postgres');
  const db = createDb({
    connectionString: configuration.DATABASE_URL,
    poolMax: configuration.DATABASE_POOL_MAX,
    statementTimeoutMs: configuration.POSTGRES_STATEMENT_TIMEOUT_MS,
    idleInTransactionSessionTimeoutMs: configuration.POSTGRES_IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS,
    connectionTimeoutMs: configuration.POSTGRES_CONNECTION_TIMEOUT_MS,
    ssl: configuration.DATABASE_SSL,
  });

  logger.info('Controller starting', {
    serverUrl: configuration.SERVER_URL,
    mTlsEnabled: configuration.MTLS_ENABLED,
  });

  const memory = memoryIngestFromConfig({
    config: configuration,
    store: new PostgresMemoryIngestStore(db),
    tenantMemory: {
      memoryProviderStore: isTrueFoundryModeEnabled(configuration)
        ? new TrueFoundryMemoryProviderStore()
        : new PostgresMemoryProviderStore(db),
      configurationStore: new PostgresConfigurationStore(db),
      providers: new MemoryProviderCache({ logger }),
    },
  });
  if (memory !== undefined) {
    logger.info('Memory ingestion enabled', {
      interval_ms: memory.config.intervalMs,
      max_sessions_per_run: memory.config.maxSessionsPerRun,
    });
  }

  runController({
    scheduleStore: new PostgresScheduleStore(db),
    withTransaction: callback => db.transaction().execute(callback),
    logger,
    memory,
    gracefulTimeoutSeconds: configuration.GRACEFUL_TIMEOUT_SECONDS,
    onStopped: () => db.destroy(),
  });
} catch (error) {
  console.error('Failed to start controller:', error instanceof Error ? error.message : error);
  process.exit(1);
}
