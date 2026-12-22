import { sql, type Kysely } from 'kysely';

/**
 * Mirrors db/postgres/migrations/20261222_000001_channel_self_subscribe.ts.
 * STRICT has no boolean, so `self_subscribe` is INTEGER 0/1.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`ALTER TABLE channel ADD COLUMN self_subscribe INTEGER NOT NULL DEFAULT 0`.execute(trx);
    await sql`UPDATE channel SET manifest = jsonb_remove(manifest, '$.status')`.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`UPDATE channel SET manifest = jsonb_set(manifest, '$.status', status)`.execute(trx);
    await sql`ALTER TABLE channel DROP COLUMN self_subscribe`.execute(trx);
  });
}
