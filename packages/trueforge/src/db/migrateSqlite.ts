import { promises as fs } from 'node:fs';
import path from 'node:path';

import type { Kysely } from 'kysely';
import { FileMigrationProvider, Migrator } from 'kysely/migration';

import { sql } from 'kysely';
import { importAbsoluteModule } from '../util/crossPlatform';
import { assertDatabaseSchema } from './schemaReadiness';
import { assertMigrationHistory } from './sqlite/migrationCompatibility';
import type { Database } from './sqlite/types';

/**
 * Runs all pending SQLite migrations.
 *
 * Used at sqlite startup and by SQLite store tests.
 * Resolves `…/sqlite/migrations` next to this module (source or `dist/`).
 *
 * Kysely does not wrap SQLite migrations in a transaction (`supportsTransactionalDdl`
 * is false). Migrations that need atomicity open `db.transaction()` themselves;
 * `PRAGMA foreign_keys` must stay outside that txn.
 */
export async function migrateSqliteToLatest(db: Kysely<Database>): Promise<void> {
  const provider = new FileMigrationProvider({
    fs,
    path,
    import: importAbsoluteModule,
    migrationFolder: path.join(import.meta.dirname, 'sqlite', 'migrations'),
  });
  const tables = await db.introspection.getTables({ withInternalKyselyTables: true });
  if (tables.some(table => table.name === 'kysely_migration')) {
    const history = await sql<{ name: string }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db);
    assertMigrationHistory({
      applied: history.rows.map(row => row.name),
      available: Object.keys(await provider.getMigrations()),
    });
  }
  const migrator = new Migrator({ db, provider });

  const { error, results } = await migrator.migrateToLatest();

  results?.forEach(it => {
    if (it.status === 'Error') {
      console.error(`failed to execute migration "${it.migrationName}"`);
    }
  });

  if (error) {
    if (error instanceof Error) {
      throw error;
    }
    throw new Error('failed to migrate', { cause: error });
  }
  assertDatabaseSchema({ tables: await db.introspection.getTables(), backend: 'sqlite', schema: undefined });
}
