import { sql, type Kysely } from 'kysely';

/** Replace artifact.latest_entry_point with the latest version's full files_metadata. */
export async function up<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`ALTER TABLE artifact ADD COLUMN latest_file_metadata jsonb, DROP COLUMN latest_entry_point`.execute(db);
  await sql`
    UPDATE artifact
    SET latest_file_metadata = artifact_version.files_metadata
    FROM artifact_version
    WHERE artifact_version.artifact_id = artifact.id AND artifact_version.version = artifact.latest_version
  `.execute(db);
}

// Drops latest_file_metadata only after backfilling latest_entry_point from it.
export async function down<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`ALTER TABLE artifact ADD COLUMN latest_entry_point text`.execute(db);
  await sql`UPDATE artifact SET latest_entry_point = latest_file_metadata->>'entry_point'`.execute(db);
  await sql`ALTER TABLE artifact DROP COLUMN latest_file_metadata`.execute(db);
}
