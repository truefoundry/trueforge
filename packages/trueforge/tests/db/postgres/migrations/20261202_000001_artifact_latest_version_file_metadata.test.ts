import { sql } from 'kysely';

import { down, up } from '../../../../src/db/postgres/migrations/20261202_000001_artifact_latest_version_file_metadata';
import { createPostgresTestDatabase, type PostgresTestDatabase } from '../testDatabase';

const describePg = process.env['PG_STORE_TESTS_ENABLED'] === '1' ? describe : describe.skip;
const PREVIOUS_MIGRATION = '20261126_000001_agent_spec_model_type';
const SUBJECT = JSON.stringify({ subject_id: 'u', subject_type: 'user', subject_display_name: 'U' });

function filesMetadata(entry_point: string) {
  return { entry_point, total_bytes: 1, root_path: `artifacts/default/report/${entry_point}` };
}

describePg('Postgres artifact latest_version_file_metadata migration', () => {
  let env: PostgresTestDatabase | undefined;

  beforeEach(async () => {
    env = await createPostgresTestDatabase(PREVIOUS_MIGRATION);
    if (env === undefined) {
      throw new Error('Postgres test environment unavailable despite globalSetup probe');
    }
    for (const [id, latest_version, latest_entry_point] of [
      ['report', 2, 'b.html'],
      ['empty', 0, null],
    ] as const) {
      await sql`
        INSERT INTO artifact (
          id, tenant_id, name, latest_version, latest_entry_point, created_by_subject, created_by_session_id,
          created_at, updated_at
        ) VALUES (${id}, 'default', ${id}, ${latest_version}, ${latest_entry_point}, ${SUBJECT}::jsonb, 's1', now(), now())
      `.execute(env.db);
    }
    for (const [version, entry_point] of [
      [1, 'a.html'],
      [2, 'b.html'],
    ] as const) {
      await sql`
        INSERT INTO artifact_version (
          artifact_id, version, files_metadata, created_at, created_by_subject, created_by_session_id
        ) VALUES ('report', ${version}, ${JSON.stringify(filesMetadata(entry_point))}::jsonb, now(), ${SUBJECT}::jsonb, 's1')
      `.execute(env.db);
    }
  }, 120_000);

  afterEach(async () => {
    await env?.teardown();
  });

  async function migrate(direction: 'up' | 'down'): Promise<void> {
    if (env === undefined) {
      throw new Error('Postgres test environment not initialized');
    }
    await env.db.transaction().execute(async transaction => {
      if (direction === 'up') {
        await up(transaction);
      } else {
        await down(transaction);
      }
    });
  }

  async function readColumn(column: 'latest_version_file_metadata' | 'latest_entry_point'): Promise<unknown[]> {
    if (env === undefined) {
      throw new Error('Postgres test environment not initialized');
    }
    const result = await sql<{ value: unknown }>`
      SELECT ${sql.ref(column)} AS value FROM artifact ORDER BY id DESC
    `.execute(env.db);
    return result.rows.map(row => row.value);
  }

  it('backfills the latest version files_metadata and restores latest_entry_point on down', async () => {
    await migrate('up');
    expect(await readColumn('latest_version_file_metadata')).toEqual([filesMetadata('b.html'), null]);

    await migrate('down');
    expect(await readColumn('latest_entry_point')).toEqual(['b.html', null]);
  });
});
