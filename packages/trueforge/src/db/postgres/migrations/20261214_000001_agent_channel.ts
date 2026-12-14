import { sql, type Kysely } from 'kysely';
import {
  AGENT_CHANNEL_AGENT_ID_FK,
  AGENT_CHANNEL_AGENT_TYPE_UQ,
  AGENT_CHANNEL_EXTERNAL_REF_UQ,
  AGENT_CHANNEL_NAME_UQ,
} from '../../indexes';

/**
 * Agent channels (canonical DDL owner): an external messaging app connected to one agent. A Slack
 * channel carries its app credentials in `manifest`, and `external_ref` holds the Slack app id
 * inbound events are routed by.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .createTable('agent_channel')
    .addColumn('id', 'text', col => col.notNull())
    .addColumn('tenant_id', 'text', col => col.notNull())
    .addColumn('type', 'text', col => col.notNull())
    .addColumn('agent_id', 'text', col => col.notNull())
    .addColumn('agent_name', 'text', col => col.notNull())
    .addColumn('name', 'text', col => col.notNull())
    .addColumn('external_ref', 'text', col => col.notNull())
    .addColumn('manifest', 'jsonb', col => col.notNull())
    .addColumn('status', 'text', col => col.notNull())
    .addColumn('created_by_subject', 'jsonb', col => col.notNull())
    .addColumn('created_at', 'timestamptz', col => col.notNull())
    .addColumn('updated_at', 'timestamptz', col => col.notNull())
    .addPrimaryKeyConstraint('agent_channel_pkey', ['id'])
    .addForeignKeyConstraint(AGENT_CHANNEL_AGENT_ID_FK, ['agent_id'], 'agent', ['id'], cb => cb.onDelete('cascade'))
    .execute();
  await db.schema
    .createIndex(AGENT_CHANNEL_NAME_UQ)
    .on('agent_channel')
    .columns(['tenant_id', 'agent_id', 'name'])
    .unique()
    .execute();
  await db.schema
    .createIndex(AGENT_CHANNEL_EXTERNAL_REF_UQ)
    .on('agent_channel')
    .columns(['type', 'external_ref'])
    .unique()
    .execute();
  await db.schema
    .createIndex(AGENT_CHANNEL_AGENT_TYPE_UQ)
    .on('agent_channel')
    .columns(['tenant_id', 'agent_id', 'type'])
    .unique()
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.dropTable('agent_channel').ifExists().cascade().execute();
}
