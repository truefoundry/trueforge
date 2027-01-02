import type Database from 'better-sqlite3';

export function validateDatabaseIdentity(identity: string): void {
  if (!/^[0-9a-f]{32}$/.test(identity)) {
    throw new Error('SQLITE_EXPECTED_DATABASE_ID must contain 32 lowercase hexadecimal characters');
  }
}

/** Verify on the actual connection before any migration or initialization. Never enroll automatically. */
export function verifyDatabaseIdentity(input: { database: Database.Database; expected: string }): void {
  validateDatabaseIdentity(input.expected);
  const exists = input.database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'trueforge_database_identity'")
    .get();
  if (exists === undefined) {
    throw new Error(
      'SQLite database identity missing; verify the database path or enroll the verified installation explicitly',
    );
  }
  const rows: unknown[] = input.database.prepare('SELECT identity FROM trueforge_database_identity').all();
  const row = rows[0];
  if (
    rows.length !== 1 ||
    typeof row !== 'object' ||
    row === null ||
    !('identity' in row) ||
    row.identity !== input.expected
  ) {
    throw new Error('SQLite database identity mismatch; startup blocked before migrations');
  }
}

/** Explicit offline enrollment. Does not overwrite an existing identity. */
export function enrollDatabaseIdentity(input: { database: Database.Database; identity: string }): void {
  validateDatabaseIdentity(input.identity);
  input.database
    .transaction(() => {
      const tables = input.database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session', 'configuration', 'kysely_migration')",
        )
        .all();
      if (tables.length !== 3) {
        throw new Error('Cannot enroll an unrecognized or unmigrated TrueForge database');
      }
      input.database.exec('CREATE TABLE trueforge_database_identity (identity TEXT NOT NULL PRIMARY KEY)');
      input.database.prepare('INSERT INTO trueforge_database_identity (identity) VALUES (?)').run(input.identity);
    })
    .immediate();
}
