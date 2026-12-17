import { sql, type Kysely } from 'kysely';
import { CHANNEL_THREAD_SESSION_ID_IDX } from '../../indexes';

/** Channel threads for SQLite. Mirrors the Postgres `channel_thread` table; timestamps are ISO-8601 TEXT. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE channel_thread (
        channel_id TEXT NOT NULL REFERENCES channel (id) ON DELETE CASCADE,
        thread_ref TEXT NOT NULL,
        session_id TEXT NOT NULL REFERENCES session (session_id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (channel_id, thread_ref)
      ) STRICT
    `.execute(trx);
    await sql`
      CREATE INDEX ${sql.raw(CHANNEL_THREAD_SESSION_ID_IDX)}
        ON channel_thread (session_id)
    `.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`DROP TABLE IF EXISTS channel_thread`.execute(trx);
  });
}
