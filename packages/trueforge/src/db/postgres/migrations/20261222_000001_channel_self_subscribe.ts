import { sql, type Kysely } from 'kysely';

/** Adds the channel-level `self_subscribe` flag and drops `status` from the manifest; the `status` column owns it. */
export async function up<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .alterTable('channel')
    .addColumn('self_subscribe', 'boolean', col => col.notNull().defaultTo(false))
    .execute();
  await sql`UPDATE channel SET manifest = manifest - 'status'`.execute(db);
}

export async function down<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`UPDATE channel SET manifest = jsonb_set(manifest, '{status}', to_jsonb(status))`.execute(db);
  await db.schema.alterTable('channel').dropColumn('self_subscribe').execute();
}
