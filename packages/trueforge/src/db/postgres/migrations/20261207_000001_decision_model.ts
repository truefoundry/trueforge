import { sql, type Kysely } from 'kysely';
import { DECISION_MODEL_TENANT_DEFAULT_UQ } from '../../indexes';

/**
 * Configured decision model (canonical DDL owner).
 *
 * One row per `(tenant_id, name)`; at most one per tenant is the default Auto uses. Manifest (model id, base URL, auth) is one jsonb document
 * validated by Zod on every write.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema
    .createTable('decision_model')
    .addColumn('tenant_id', 'text', col => col.notNull())
    .addColumn('name', 'text', col => col.notNull())
    .addColumn('is_default', 'boolean', col => col.notNull().defaultTo(false))
    .addColumn('manifest', 'jsonb', col => col.notNull())
    .addColumn('created_at', 'timestamptz', col => col.notNull())
    .addColumn('updated_at', 'timestamptz', col => col.notNull())
    .addPrimaryKeyConstraint('decision_model_pkey', ['tenant_id', 'name'])
    .execute();
  await sql`
    CREATE UNIQUE INDEX ${sql.raw(DECISION_MODEL_TENANT_DEFAULT_UQ)}
      ON decision_model (tenant_id)
      WHERE is_default
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await db.schema.dropTable('decision_model').ifExists().cascade().execute();
}
