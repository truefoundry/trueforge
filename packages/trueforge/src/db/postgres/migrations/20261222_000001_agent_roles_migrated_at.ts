import { sql, type Kysely } from 'kysely';
import { AGENT_ROLES_MIGRATED_AT_IDX } from '../../indexes';

/** Null until the agent's ServiceFoundry roles are copied into `access_control`. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.alterTable('agent').addColumn('roles_migrated_at', 'timestamptz').execute();
  await sql`CREATE INDEX ${sql.raw(AGENT_ROLES_MIGRATED_AT_IDX)} ON agent (roles_migrated_at)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`DROP INDEX IF EXISTS ${sql.raw(AGENT_ROLES_MIGRATED_AT_IDX)}`.execute(db);
  await db.schema.alterTable('agent').dropColumn('roles_migrated_at').execute();
}
