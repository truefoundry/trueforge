import { sql, type Kysely } from 'kysely';

/**
 * Mirrors db/postgres/migrations/20261211_000001_access_control_resource_role.ts.
 * Rebuild: SQLite cannot change a primary key in place.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE access_control_new (
        id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL REFERENCES session(session_id) ON DELETE CASCADE,
        subject_type TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (id)
      ) STRICT
    `.execute(trx);
    await sql`
      INSERT INTO access_control_new (
        id, tenant_id, resource_type, resource_id, subject_type, subject_id, role, created_at
      )
      SELECT
        lower(hex(randomblob(16))),
        tenant_id,
        'session',
        session_id,
        'user',
        CASE WHEN subject_type = 'tenant' THEN '*' ELSE subject_id END,
        'session-viewer',
        created_at
      FROM access_control
      WHERE NOT ((subject_type = 'tenant' AND subject_id <> tenant_id) OR (subject_type = 'user' AND subject_id = '*'))
    `.execute(trx);
    await sql`DROP TABLE access_control`.execute(trx);
    await sql`ALTER TABLE access_control_new RENAME TO access_control`.execute(trx);
    await sql`
      CREATE UNIQUE INDEX access_control_resource_uq
        ON access_control (tenant_id, resource_type, resource_id, subject_type, subject_id, role)
    `.execute(trx);
    await sql`
      CREATE INDEX access_control_subject_idx
        ON access_control (tenant_id, subject_type, subject_id, resource_type, resource_id, role)
    `.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE access_control_old (
        tenant_id TEXT NOT NULL,
        session_id TEXT NOT NULL REFERENCES session(session_id) ON DELETE CASCADE,
        subject_type TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        granted_by_subject BLOB NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, session_id, subject_type, subject_id)
      ) STRICT
    `.execute(trx);
    await sql`
      INSERT INTO access_control_old (tenant_id, session_id, subject_type, subject_id, granted_by_subject, created_at)
      SELECT
        a.tenant_id,
        a.resource_id,
        CASE WHEN a.subject_id = '*' THEN 'tenant' ELSE a.subject_type END,
        CASE WHEN a.subject_id = '*' THEN a.tenant_id ELSE a.subject_id END,
        s.created_by_subject,
        a.created_at
      FROM access_control AS a
      JOIN session AS s ON s.session_id = a.resource_id
      WHERE a.resource_type = 'session' AND a.role = 'session-viewer'
    `.execute(trx);
    await sql`DROP TABLE access_control`.execute(trx);
    await sql`ALTER TABLE access_control_old RENAME TO access_control`.execute(trx);
  });
}
