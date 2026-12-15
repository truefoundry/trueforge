import { sql, type Kysely } from 'kysely';

/**
 * Session grants become resource role grants: `session_id` → `resource_id` with `resource_type = 'session'`
 * and `role = 'session-viewer'`; tenant grants become `user` grants on `*`; `granted_by_subject` is dropped.
 * The session FK is dropped so grants can target any resource. Down restores the granter as the session owner,
 * the only subject allowed to grant.
 */
export async function up<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`ALTER TABLE access_control DROP CONSTRAINT access_control_session_fkey`.execute(db);
  await sql`ALTER TABLE access_control RENAME COLUMN session_id TO resource_id`.execute(db);
  await sql`
    ALTER TABLE access_control
      ADD COLUMN id text NOT NULL DEFAULT gen_random_uuid()::text,
      ADD COLUMN resource_type text NOT NULL DEFAULT 'session',
      ADD COLUMN role text NOT NULL DEFAULT 'session-viewer',
      DROP COLUMN granted_by_subject
  `.execute(db);
  await sql`
    ALTER TABLE access_control
      ALTER COLUMN id DROP DEFAULT,
      ALTER COLUMN resource_type DROP DEFAULT,
      ALTER COLUMN role DROP DEFAULT
  `.execute(db);
  // Neither shape ever granted access, and both would collide with the rewritten tenant rows.
  await sql`
    DELETE FROM access_control
    WHERE (subject_type = 'tenant' AND subject_id <> tenant_id) OR (subject_type = 'user' AND subject_id = '*')
  `.execute(db);
  await sql`UPDATE access_control SET subject_type = 'user', subject_id = '*' WHERE subject_type = 'tenant'`.execute(
    db,
  );
  await sql`
    ALTER TABLE access_control
      DROP CONSTRAINT access_control_pkey,
      ADD CONSTRAINT access_control_pkey PRIMARY KEY (id)
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX access_control_resource_uq
      ON access_control (tenant_id, resource_type, resource_id, subject_type, subject_id, role)
  `.execute(db);
  await sql`
    CREATE INDEX access_control_subject_idx
      ON access_control (tenant_id, subject_type, subject_id, resource_type, resource_id, role)
  `.execute(db);
}

export async function down<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`
    DELETE FROM access_control AS a
    WHERE a.resource_type <> 'session' OR a.role <> 'session-viewer'
      OR NOT EXISTS (SELECT 1 FROM session AS s WHERE s.session_id = a.resource_id)
  `.execute(db);
  await sql`
    UPDATE access_control SET subject_type = 'tenant', subject_id = tenant_id
    WHERE subject_type = 'user' AND subject_id = '*'
  `.execute(db);
  await sql`DROP INDEX access_control_subject_idx`.execute(db);
  await sql`DROP INDEX access_control_resource_uq`.execute(db);
  await sql`
    ALTER TABLE access_control
      DROP CONSTRAINT access_control_pkey,
      DROP COLUMN id,
      DROP COLUMN resource_type,
      DROP COLUMN role,
      ADD COLUMN granted_by_subject jsonb
  `.execute(db);
  await sql`ALTER TABLE access_control RENAME COLUMN resource_id TO session_id`.execute(db);
  await sql`
    UPDATE access_control AS a SET granted_by_subject = s.created_by_subject
    FROM session AS s
    WHERE s.session_id = a.session_id
  `.execute(db);
  await sql`ALTER TABLE access_control ALTER COLUMN granted_by_subject SET NOT NULL`.execute(db);
  await sql`
    ALTER TABLE access_control
      ADD CONSTRAINT access_control_pkey PRIMARY KEY (tenant_id, session_id, subject_type, subject_id),
      ADD CONSTRAINT access_control_session_fkey FOREIGN KEY (session_id) REFERENCES session (session_id)
        ON DELETE CASCADE
  `.execute(db);
}
