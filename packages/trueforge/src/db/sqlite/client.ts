import Database from 'better-sqlite3';
import {
  CompiledQuery,
  Kysely,
  ParseJSONResultsPlugin,
  SqliteAdapter,
  SqliteDriver,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type DatabaseConnection,
  type Dialect,
  type Driver,
  type QueryCompiler,
  type TransactionSettings,
} from 'kysely';

import { verifyDatabaseIdentity } from './databaseIdentity';
import { verifyRecoveryCheckpoint } from './recoveryCheckpoint';
import type { Database as Schema } from './types';

/**
 * Wraps SqliteDriver and maps Kysely access mode onto SQLite begin kinds:
 * - omit / `read only` → deferred BEGIN (matches Postgres default feel)
 * - `read write` → BEGIN IMMEDIATE (RESERVED write lock)
 *
 * Stock SqliteDriver.d.ts omits `settings` on beginTransaction; compose instead of override.
 */
class ImmediateSqliteDriver implements Driver {
  readonly #inner: SqliteDriver;

  constructor(database: Database.Database) {
    this.#inner = new SqliteDriver({ database });
  }

  init(): Promise<void> {
    return this.#inner.init();
  }

  acquireConnection(): Promise<DatabaseConnection> {
    return this.#inner.acquireConnection();
  }

  async beginTransaction(connection: DatabaseConnection, settings: TransactionSettings): Promise<void> {
    const begin = settings.accessMode === 'read write' ? 'begin immediate' : 'begin';
    await connection.executeQuery(CompiledQuery.raw(begin));
  }

  commitTransaction(connection: DatabaseConnection): Promise<void> {
    return this.#inner.commitTransaction(connection);
  }

  rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    return this.#inner.rollbackTransaction(connection);
  }

  savepoint(
    connection: DatabaseConnection,
    savepointName: string,
    compileQuery: QueryCompiler['compileQuery'],
  ): Promise<void> {
    return this.#inner.savepoint(connection, savepointName, compileQuery);
  }

  rollbackToSavepoint(
    connection: DatabaseConnection,
    savepointName: string,
    compileQuery: QueryCompiler['compileQuery'],
  ): Promise<void> {
    return this.#inner.rollbackToSavepoint(connection, savepointName, compileQuery);
  }

  releaseSavepoint(
    connection: DatabaseConnection,
    savepointName: string,
    compileQuery: QueryCompiler['compileQuery'],
  ): Promise<void> {
    return this.#inner.releaseSavepoint(connection, savepointName, compileQuery);
  }

  releaseConnection(): Promise<void> {
    return this.#inner.releaseConnection();
  }

  destroy(): Promise<void> {
    return this.#inner.destroy();
  }
}

class ImmediateSqliteDialect implements Dialect {
  readonly #database: Database.Database;

  constructor(database: Database.Database) {
    this.#database = database;
  }

  createDriver(): Driver {
    return new ImmediateSqliteDriver(this.#database);
  }

  createQueryCompiler() {
    return new SqliteQueryCompiler();
  }

  createAdapter() {
    return new SqliteAdapter();
  }

  createIntrospector(db: Kysely<unknown>) {
    return new SqliteIntrospector(db);
  }
}

function applyPragmas(database: Database.Database): void {
  database.pragma('journal_mode = WAL');
  // Autocheckpoint ~4 MiB; leftover WAL 64 MiB after checkpoint (Rails/common WAL-app default).
  database.pragma('wal_autocheckpoint = 1000');
  database.pragma('journal_size_limit = 67108864');
  database.pragma('busy_timeout = 5000');
  database.pragma('synchronous = NORMAL');
  database.pragma('foreign_keys = ON');
  database.pragma('temp_store = MEMORY');
  database.pragma('cache_size = -10240');
}

/**
 * Result aliases that are `json(...)` projections of JSONB columns.
 * Plain TEXT (title, ids, timestamps) must not be parsed even when they look like JSON.
 */
const JSON_RESULT_COLUMNS = new Set([
  'agent_spec',
  'custom',
  'metadata',
  'metrics',
  'last_turn_details',
  'ancestor_ids',
  'input',
  'state',
  'checkpoint',
  'agent_info',
  'current_context_usage',
  'body',
  'capability_state',
  'turn_checkpoint',
  'turn_state',
  'thread_checkpoint',
  'event',
  'payload',
  'manifest',
  'metadata',
  'internal_metadata',
  'oauth_server',
  'oauth_client',
  'token',
  'auth_data',
  'created_by_subject',
  'files_metadata',
  'latest_file_metadata',
  'source',
  // sandbox_environment ↔ version join aliases
  'ver_manifest',
  'ver_internal_metadata',
  'ver_created_by_subject',
]);

/** Top-level row field only — `$[0]."body"`, not `$[0]."body"."content"`. */
function shouldParseJsonResultColumn(_value: string, jsonPath: string): boolean {
  const match = /^\$\[\d+\]\."([^"]+)"$/.exec(jsonPath);
  const column = match?.[1];
  return column !== undefined && JSON_RESULT_COLUMNS.has(column);
}

export function createSqliteDb(
  filename: string,
  expectedIdentity?: string,
  expectedCheckpoint?: string,
): Kysely<Schema> {
  if (expectedCheckpoint !== undefined && expectedIdentity === undefined) {
    throw new Error('SQLite recovery checkpoint requires database identity pinning');
  }
  const database = new Database(filename, { fileMustExist: expectedIdentity !== undefined });
  try {
    if (expectedIdentity !== undefined) {
      verifyDatabaseIdentity({ database, expected: expectedIdentity });
    }
    if (expectedCheckpoint !== undefined) {
      verifyRecoveryCheckpoint({ database, expected: expectedCheckpoint });
    }
    applyPragmas(database);
  } catch (error) {
    database.close();
    throw error;
  }
  return new Kysely<Schema>({
    dialect: new ImmediateSqliteDialect(database),
    // Parse only projected JSON columns once; never re-parse nested string values.
    plugins: [new ParseJSONResultsPlugin({ shouldParse: shouldParseJsonResultColumn })],
  });
}

/**
 * Match better-sqlite3 unique constraint errors without brittle instanceof checks.
 */
export function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return false;
  }
  const code = err.code;
  return code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT_PRIMARYKEY';
}

/** Match better-sqlite3 foreign key errors; SQLite does not name the violated constraint. */
export function isForeignKeyViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY';
}
