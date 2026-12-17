import { sql, type Kysely } from 'kysely';

/** Channel subscriptions (canonical DDL owner): which session an external conversation thread continues. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .createTable('channel_subscription')
    .addColumn('tenant_id', 'text', col => col.notNull())
    .addColumn('channel_id', 'text', col => col.notNull())
    .addColumn('thread_ref', 'text', col => col.notNull())
    .addColumn('session_id', 'text', col => col.notNull())
    .addPrimaryKeyConstraint('channel_subscription_pkey', ['tenant_id', 'channel_id', 'thread_ref'])
    .addForeignKeyConstraint('channel_subscription_channel_id_fk', ['channel_id'], 'channel', ['id'], cb =>
      cb.onDelete('cascade'),
    )
    .addForeignKeyConstraint('channel_subscription_session_id_fk', ['session_id'], 'session', ['session_id'], cb =>
      cb.onDelete('cascade'),
    )
    .execute();
  await db.schema
    .createIndex('channel_subscription_tenant_id_session_id_idx')
    .on('channel_subscription')
    .columns(['tenant_id', 'session_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.dropTable('channel_subscription').ifExists().execute();
}
