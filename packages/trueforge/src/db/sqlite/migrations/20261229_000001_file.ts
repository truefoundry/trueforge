import { sql, type Kysely } from 'kysely';

/** Stored files for SQLite. Mirrors the Postgres `file` and `session_file` tables. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE file (
        id TEXT NOT NULL PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        content BLOB,
        file_path TEXT,
        file_metadata BLOB NOT NULL,
        created_by_subject BLOB NOT NULL,
        created_at TEXT NOT NULL,
        CONSTRAINT file_content_or_file_path_check CHECK ((content IS NULL) <> (file_path IS NULL))
      ) STRICT
    `.execute(trx);
    await sql`
      CREATE TABLE session_file (
        tenant_id TEXT NOT NULL,
        file_id TEXT NOT NULL REFERENCES file (id),
        session_id TEXT NOT NULL REFERENCES session (session_id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL,
        PRIMARY KEY (file_id, tenant_id, session_id, turn_id)
      ) STRICT
    `.execute(trx);
    await sql`CREATE INDEX session_file_session_id_idx ON session_file (session_id)`.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`DROP TABLE IF EXISTS session_file`.execute(trx);
    await sql`DROP TABLE IF EXISTS file`.execute(trx);
  });
}
