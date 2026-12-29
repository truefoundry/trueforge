import { sql, type Kysely } from 'kysely';

/** Mirrors db/postgres/migrations/20261229_000001_turn_user_input_policy.ts. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE turn ADD COLUMN user_input_policy BLOB`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE turn DROP COLUMN user_input_policy`.execute(db);
}
