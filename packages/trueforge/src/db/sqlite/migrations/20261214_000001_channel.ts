import { sql, type Kysely } from 'kysely';
import { CHANNEL_AGENT_TYPE_UQ, CHANNEL_EXTERNAL_REF_UQ } from '../../indexes';

/**
 * Agent channels for SQLite. Mirrors the Postgres `channel` table: manifest and
 * created_by_subject are BLOB SQLite JSONB, timestamps are ISO-8601 TEXT.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE channel (
        id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        type TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        external_ref TEXT NOT NULL,
        manifest BLOB NOT NULL,
        status TEXT NOT NULL,
        created_by_subject BLOB NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (id),
        FOREIGN KEY (agent_id) REFERENCES agent (id) ON DELETE CASCADE
      ) STRICT
    `.execute(trx);
    await sql`
      CREATE UNIQUE INDEX ${sql.raw(CHANNEL_EXTERNAL_REF_UQ)}
        ON channel (type, external_ref)
    `.execute(trx);
    await sql`
      CREATE UNIQUE INDEX ${sql.raw(CHANNEL_AGENT_TYPE_UQ)}
        ON channel (tenant_id, agent_id, type)
    `.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`DROP TABLE IF EXISTS channel`.execute(trx);
  });
}
