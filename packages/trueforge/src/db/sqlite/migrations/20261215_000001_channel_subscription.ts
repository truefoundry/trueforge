import { sql, type Kysely } from 'kysely';

/** Channel subscriptions for SQLite. Mirrors the Postgres `channel_subscription` table. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE channel_subscription (
        tenant_id TEXT NOT NULL,
        channel_id TEXT NOT NULL REFERENCES channel (id) ON DELETE CASCADE,
        thread_ref TEXT NOT NULL,
        session_id TEXT NOT NULL REFERENCES session (session_id) ON DELETE CASCADE,
        PRIMARY KEY (tenant_id, channel_id, thread_ref)
      ) STRICT
    `.execute(trx);
    await sql`
      CREATE INDEX channel_subscription_tenant_id_session_id_idx
        ON channel_subscription (tenant_id, session_id)
    `.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`DROP TABLE IF EXISTS channel_subscription`.execute(trx);
  });
}
