import { sql, type Kysely } from 'kysely';

/**
 * Configured decision model (canonical DDL owner).
 *
 * Singleton per tenant: PK is `tenant_id` only. Manifest (model id, base URL, auth) is one
 * jsonb document validated by Zod on every write.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .createTable('decision_model')
    .addColumn('tenant_id', 'text', col => col.notNull())
    .addColumn('manifest', 'jsonb', col => col.notNull())
    .addColumn('created_at', 'timestamptz', col => col.notNull())
    .addColumn('updated_at', 'timestamptz', col => col.notNull())
    .addPrimaryKeyConstraint('decision_model_pkey', ['tenant_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.dropTable('decision_model').ifExists().cascade().execute();
}
