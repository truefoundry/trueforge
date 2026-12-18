import { sql } from 'kysely';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { createSqliteDb } from '../../../src/db/sqlite/client';

test('fresh and already migrated SQLite databases pass startup validation', async () => {
  const db = createSqliteDb(':memory:');
  try {
    await migrateSqliteToLatest(db);
    await migrateSqliteToLatest(db);
  } finally {
    await db.destroy();
  }
});

test('migration history does not hide a missing table', async () => {
  const db = createSqliteDb(':memory:');
  try {
    await migrateSqliteToLatest(db);
    await sql`DROP TABLE memory_provider`.execute(db);
    await expect(migrateSqliteToLatest(db)).rejects.toThrow('missing: memory_provider');
  } finally {
    await db.destroy();
  }
});

test('migration history does not hide a missing column', async () => {
  const db = createSqliteDb(':memory:');
  try {
    await migrateSqliteToLatest(db);
    await sql`ALTER TABLE configuration RENAME COLUMN manifest TO broken_manifest`.execute(db);
    await expect(migrateSqliteToLatest(db)).rejects.toThrow('configuration.manifest');
  } finally {
    await db.destroy();
  }
});

test('newer migration history is rejected by an older application', async () => {
  const db = createSqliteDb(':memory:');
  try {
    await migrateSqliteToLatest(db);
    await sql`INSERT INTO kysely_migration (name, timestamp) VALUES ('99999999_future', '2099-01-01T00:00:00Z')`.execute(
      db,
    );
    await expect(migrateSqliteToLatest(db)).rejects.toThrow('migration history incompatible');
  } finally {
    await db.destroy();
  }
});
