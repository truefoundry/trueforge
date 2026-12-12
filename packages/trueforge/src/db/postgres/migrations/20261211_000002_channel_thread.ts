import { sql, type Kysely } from 'kysely';
import { CHANNEL_THREAD_SESSION_ID_IDX } from '../../indexes';

/**
 * External conversation threads (e.g. Slack) mapped to the session that answers in them, per
 * trigger. A row is the thread's subscription: later messages in it continue the session.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .createTable('channel_thread')
    .addColumn('trigger_id', 'text', col => col.notNull())
    .addColumn('thread_ref', 'text', col => col.notNull())
    .addColumn('session_id', 'text', col => col.notNull())
    .addColumn('created_at', 'timestamptz', col => col.notNull())
    .addColumn('last_activity_at', 'timestamptz', col => col.notNull())
    .addPrimaryKeyConstraint('channel_thread_pkey', ['trigger_id', 'thread_ref'])
    .addForeignKeyConstraint('channel_thread_trigger_fkey', ['trigger_id'], 'agent_trigger', ['id'], fk =>
      fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint('channel_thread_session_fkey', ['session_id'], 'session', ['session_id'], fk =>
      fk.onDelete('cascade'),
    )
    .execute();
  await db.schema.createIndex(CHANNEL_THREAD_SESSION_ID_IDX).on('channel_thread').columns(['session_id']).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.dropTable('channel_thread').ifExists().execute();
}
