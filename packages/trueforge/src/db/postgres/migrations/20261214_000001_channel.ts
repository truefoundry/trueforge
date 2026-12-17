import { sql, type Kysely } from 'kysely';
import { CHANNEL_AGENT_ID_FK, CHANNEL_AGENT_TYPE_UQ, CHANNEL_EXTERNAL_REF_UQ } from '../../indexes';

/**
 * Agent channels (canonical DDL owner): an external messaging app connected to one agent. A Slack
 * channel carries its app credentials in `manifest`, and `external_ref` holds the Slack app id
 * inbound events are routed by.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .createTable('channel')
    .addColumn('id', 'text', col => col.notNull())
    .addColumn('tenant_id', 'text', col => col.notNull())
    .addColumn('type', 'text', col => col.notNull())
    .addColumn('agent_id', 'text', col => col.notNull())
    .addColumn('agent_name', 'text', col => col.notNull())
    .addColumn('external_ref', 'text', col => col.notNull())
    .addColumn('manifest', 'jsonb', col => col.notNull())
    .addColumn('status', 'text', col => col.notNull())
    .addColumn('created_by_subject', 'jsonb', col => col.notNull())
    .addColumn('created_at', 'timestamptz', col => col.notNull())
    .addColumn('updated_at', 'timestamptz', col => col.notNull())
    .addPrimaryKeyConstraint('channel_pkey', ['id'])
    .addForeignKeyConstraint(CHANNEL_AGENT_ID_FK, ['agent_id'], 'agent', ['id'], cb => cb.onDelete('cascade'))
    .execute();
  await db.schema
    .createIndex(CHANNEL_EXTERNAL_REF_UQ)
    .on('channel')
    .columns(['type', 'external_ref'])
    .unique()
    .execute();
  await db.schema
    .createIndex(CHANNEL_AGENT_TYPE_UQ)
    .on('channel')
    .columns(['tenant_id', 'agent_id', 'type'])
    .unique()
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.dropTable('channel').ifExists().cascade().execute();
}
