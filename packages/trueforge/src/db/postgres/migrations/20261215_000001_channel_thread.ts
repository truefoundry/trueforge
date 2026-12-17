import { sql, type Kysely } from 'kysely';
import { CHANNEL_THREAD_SESSION_ID_IDX } from '../../indexes';

/** Channel threads (canonical DDL owner): which session an external conversation thread continues. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .createTable('channel_thread')
    .addColumn('channel_id', 'text', col => col.notNull())
    .addColumn('thread_ref', 'text', col => col.notNull())
    .addColumn('session_id', 'text', col => col.notNull())
    .addColumn('created_at', 'timestamptz', col => col.notNull())
    .addPrimaryKeyConstraint('channel_thread_pkey', ['channel_id', 'thread_ref'])
    .addForeignKeyConstraint('channel_thread_channel_id_fk', ['channel_id'], 'channel', ['id'], cb =>
      cb.onDelete('cascade'),
    )
    .addForeignKeyConstraint('channel_thread_session_id_fk', ['session_id'], 'session', ['session_id'], cb =>
      cb.onDelete('cascade'),
    )
    .execute();
  await db.schema.createIndex(CHANNEL_THREAD_SESSION_ID_IDX).on('channel_thread').column('session_id').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.dropTable('channel_thread').ifExists().execute();
}
