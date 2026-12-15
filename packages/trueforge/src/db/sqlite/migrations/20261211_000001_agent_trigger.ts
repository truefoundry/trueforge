import { sql, type Kysely } from 'kysely';
import { AGENT_TRIGGER_AGENT_ID_IDX, AGENT_TRIGGER_EXTERNAL_REF_UQ, AGENT_TRIGGER_NAME_UQ } from '../../indexes';

/**
 * Agent triggers for SQLite. Mirrors the Postgres `agent_trigger` table: manifest and
 * created_by_subject are BLOB SQLite JSONB, timestamps are ISO-8601 TEXT.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE agent_trigger (
        id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        type TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        name TEXT NOT NULL,
        external_ref TEXT,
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
      CREATE UNIQUE INDEX ${sql.raw(AGENT_TRIGGER_NAME_UQ)}
        ON agent_trigger (tenant_id, agent_id, name)
    `.execute(trx);
    await sql`
      CREATE UNIQUE INDEX ${sql.raw(AGENT_TRIGGER_EXTERNAL_REF_UQ)}
        ON agent_trigger (type, external_ref)
        WHERE external_ref IS NOT NULL
    `.execute(trx);
    await sql`
      CREATE INDEX ${sql.raw(AGENT_TRIGGER_AGENT_ID_IDX)}
        ON agent_trigger (tenant_id, agent_id)
    `.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`DROP TABLE IF EXISTS agent_trigger`.execute(trx);
  });
}
