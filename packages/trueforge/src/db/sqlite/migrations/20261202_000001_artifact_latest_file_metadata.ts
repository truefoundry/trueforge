import { sql, type Kysely } from 'kysely';

/** SQLite mirror of postgres/migrations/20261202_000001_artifact_latest_file_metadata.ts. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    // SQLite ALTER TABLE accepts one operation per statement.
    await sql`ALTER TABLE artifact ADD COLUMN latest_file_metadata BLOB`.execute(trx);
    await sql`ALTER TABLE artifact DROP COLUMN latest_entry_point`.execute(trx);
    await sql`
      UPDATE artifact
      SET latest_file_metadata = (
        SELECT files_metadata
        FROM artifact_version
        WHERE artifact_version.artifact_id = artifact.id AND artifact_version.version = artifact.latest_version
      )
    `.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`ALTER TABLE artifact ADD COLUMN latest_entry_point TEXT`.execute(trx);
    await sql`
      UPDATE artifact SET latest_entry_point = json_extract(latest_file_metadata, '$.entry_point')
    `.execute(trx);
    await sql`ALTER TABLE artifact DROP COLUMN latest_file_metadata`.execute(trx);
  });
}
