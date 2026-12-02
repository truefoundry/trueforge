/**
 * Run pending Postgres migrations and exit.
 * Usage: `pnpm migrate` (repo root or packages/trueforge); the script sets `STANDALONE=false`.
 * SQLite migrations run automatically when the server boots in standalone mode.
 */
import configuration from '../../config';
import { migrateToLatest } from '../migratePostgres';
import { createDb } from './client';

if (configuration.STANDALONE) {
  throw new Error(
    'pnpm migrate targets Postgres only; set STANDALONE=false (and provide POSTGRES_* / Redis env as needed). SQLite migrations run on standalone server boot.',
  );
}

const db = createDb({
  connectionString: configuration.DATABASE_URL,
  poolMax: configuration.DATABASE_POOL_MAX,
  statementTimeoutMs: configuration.POSTGRES_STATEMENT_TIMEOUT_MS,
  idleInTransactionSessionTimeoutMs: configuration.POSTGRES_IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS,
  ssl: configuration.DATABASE_SSL,
});

const target = new URL(configuration.DATABASE_URL);
console.log(`Migrating Postgres database ${target.pathname.slice(1)} on ${target.host}`);

try {
  await migrateToLatest(db);
} finally {
  await db.destroy();
}
