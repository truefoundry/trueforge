import { sql, type Kysely } from 'kysely';
import { AGENT_TRIGGER_AGENT_ID_IDX, AGENT_TRIGGER_EXTERNAL_REF_UQ, AGENT_TRIGGER_NAME_UQ } from '../../indexes';

/**
 * Agent triggers (canonical DDL owner): an agent-bound rule that starts sessions from an
 * external source. A Slack trigger carries its app credentials in `manifest`, and
 * `external_ref` holds the Slack app id inbound events are routed by.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .createTable('agent_trigger')
    .addColumn('id', 'text', col => col.notNull())
    .addColumn('tenant_id', 'text', col => col.notNull())
    .addColumn('type', 'text', col => col.notNull())
    .addColumn('agent_id', 'text', col => col.notNull())
    .addColumn('agent_name', 'text', col => col.notNull())
    .addColumn('name', 'text', col => col.notNull())
    .addColumn('external_ref', 'text')
    .addColumn('manifest', 'jsonb', col => col.notNull())
    .addColumn('status', 'text', col => col.notNull())
    .addColumn('created_by_subject', 'jsonb', col => col.notNull())
    .addColumn('created_at', 'timestamptz', col => col.notNull())
    .addColumn('updated_at', 'timestamptz', col => col.notNull())
    .addPrimaryKeyConstraint('agent_trigger_pkey', ['id'])
    .addForeignKeyConstraint('agent_trigger_agent_id_fk', ['agent_id'], 'agent', ['id'], cb => cb.onDelete('cascade'))
    .execute();
  await db.schema
    .createIndex(AGENT_TRIGGER_NAME_UQ)
    .on('agent_trigger')
    .columns(['tenant_id', 'agent_id', 'name'])
    .unique()
    .execute();
  await sql`
    CREATE UNIQUE INDEX ${sql.raw(AGENT_TRIGGER_EXTERNAL_REF_UQ)}
      ON agent_trigger (type, external_ref)
      WHERE external_ref IS NOT NULL
  `.execute(db);
  await db.schema
    .createIndex(AGENT_TRIGGER_AGENT_ID_IDX)
    .on('agent_trigger')
    .columns(['tenant_id', 'agent_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.dropTable('agent_trigger').ifExists().cascade().execute();
}
