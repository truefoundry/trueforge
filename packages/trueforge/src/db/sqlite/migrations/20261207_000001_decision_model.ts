import { sql, type Kysely } from 'kysely';
import { DECISION_MODEL_TENANT_DEFAULT_UQ } from '../../indexes';

/**
 * Configured decision models for SQLite. Mirrors the Postgres `decision_model` table:
 * manifest is BLOB SQLite JSONB, timestamps are ISO-8601 TEXT, `is_default` is INTEGER 0/1.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE decision_model (
        tenant_id TEXT NOT NULL,
        name TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        manifest BLOB NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, name)
      ) STRICT
    `.execute(trx);
    await sql`
      CREATE UNIQUE INDEX ${sql.raw(DECISION_MODEL_TENANT_DEFAULT_UQ)}
        ON decision_model (tenant_id)
        WHERE is_default = 1
    `.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`DROP TABLE IF EXISTS decision_model`.execute(trx);
  });
}
