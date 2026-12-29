import { sql, type Kysely } from 'kysely';

/** Stored files and the session turns that use them (canonical DDL owner). */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .createTable('file')
    .addColumn('id', 'text', col => col.primaryKey())
    .addColumn('tenant_id', 'text', col => col.notNull())
    .addColumn('content', 'bytea')
    .addColumn('object_key', 'text')
    .addColumn('file_metadata', 'jsonb', col => col.notNull())
    .addColumn('created_by_subject', 'jsonb', col => col.notNull())
    .addColumn('created_at', 'timestamptz', col => col.notNull())
    .addCheckConstraint('file_content_or_object_key_check', sql`(content IS NULL) <> (object_key IS NULL)`)
    .execute();
  // The primary key starts with file_id so it also serves the foreign key check when a file is deleted.
  await db.schema
    .createTable('session_file')
    .addColumn('tenant_id', 'text', col => col.notNull())
    .addColumn('file_id', 'text', col => col.notNull())
    .addColumn('session_id', 'text', col => col.notNull())
    .addColumn('turn_id', 'text', col => col.notNull())
    .addPrimaryKeyConstraint('session_file_pkey', ['file_id', 'tenant_id', 'session_id', 'turn_id'])
    .addForeignKeyConstraint('session_file_file_id_fk', ['file_id'], 'file', ['id'])
    .addForeignKeyConstraint('session_file_session_id_fk', ['session_id'], 'session', ['session_id'], cb =>
      cb.onDelete('cascade'),
    )
    .execute();
  await db.schema.createIndex('session_file_session_id_idx').on('session_file').column('session_id').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.dropTable('session_file').ifExists().execute();
  await db.schema.dropTable('file').ifExists().execute();
}
