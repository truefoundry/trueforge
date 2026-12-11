import { sql, type Kysely } from 'kysely';

/**
 * Session grants become resource role grants: `session_id` → `resource_id` with `resource_type = 'session'`
 * and `role = 'session-viewer'`; tenant grants become `user` grants on `*`. The session FK stays while
 * sessions are the only resource.
 */
export async function up<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`ALTER TABLE access_control RENAME COLUMN session_id TO resource_id`.execute(db);
  await sql`
    ALTER TABLE access_control
      ADD COLUMN id text NOT NULL DEFAULT gen_random_uuid()::text,
      ADD COLUMN resource_type text NOT NULL DEFAULT 'session',
      ADD COLUMN role text NOT NULL DEFAULT 'session-viewer'
  `.execute(db);
  await sql`
    ALTER TABLE access_control
      ALTER COLUMN id DROP DEFAULT,
      ALTER COLUMN resource_type DROP DEFAULT,
      ALTER COLUMN role DROP DEFAULT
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
  await sql`DELETE FROM access_control WHERE resource_type <> 'session' OR role <> 'session-viewer'`.execute(db);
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
      DROP COLUMN role
  `.execute(db);
  await sql`ALTER TABLE access_control RENAME COLUMN resource_id TO session_id`.execute(db);
  await sql`
    ALTER TABLE access_control
      ADD CONSTRAINT access_control_pkey PRIMARY KEY (tenant_id, session_id, subject_type, subject_id)
  `.execute(db);
}
