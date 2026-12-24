import { sql, type Kysely } from 'kysely';
import { AGENT_ROLES_MIGRATED_AT_IDX } from '../../indexes';

/** SQLite mirror of postgres/migrations/20261222_000001_agent_roles_migrated_at.ts. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`ALTER TABLE agent ADD COLUMN roles_migrated_at TEXT`.execute(trx);
    await sql`CREATE INDEX ${sql.raw(AGENT_ROLES_MIGRATED_AT_IDX)} ON agent (roles_migrated_at)`.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`DROP INDEX IF EXISTS ${sql.raw(AGENT_ROLES_MIGRATED_AT_IDX)}`.execute(trx);
    await sql`ALTER TABLE agent DROP COLUMN roles_migrated_at`.execute(trx);
  });
}
