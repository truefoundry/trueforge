import { sql, type Kysely } from 'kysely';

/** What a turn does instead of pausing for the user. NULL pauses. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.alterTable('turn').addColumn('user_input_policy', 'jsonb').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.alterTable('turn').dropColumn('user_input_policy').execute();
}
