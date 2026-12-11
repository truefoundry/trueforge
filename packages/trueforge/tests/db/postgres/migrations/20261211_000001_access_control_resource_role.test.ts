import { sql } from 'kysely';

import { down, up } from '../../../../src/db/postgres/migrations/20261211_000001_access_control_resource_role';
import { createPostgresTestDatabase, type PostgresTestDatabase } from '../testDatabase';

const describePg = process.env['PG_STORE_TESTS_ENABLED'] === '1' ? describe : describe.skip;
const PREVIOUS_MIGRATION = '20261207_000001_decision_model';
const SUBJECT = JSON.stringify({ subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' });
const SPEC = JSON.stringify({ model: { type: 'fixed', name: 'p/m' }, instructions: 'x' });

describePg('Postgres access_control resource role migration', () => {
  let env: PostgresTestDatabase | undefined;

  beforeEach(async () => {
    env = await createPostgresTestDatabase(PREVIOUS_MIGRATION);
    if (env === undefined) {
      throw new Error('Postgres test environment unavailable despite globalSetup probe');
    }
    await sql`
      INSERT INTO session (
        tenant_id, session_id, created_by_subject, agent_spec, metadata, metrics, created_at, updated_at,
        last_activity_timestamp_ms
      ) VALUES ('t1', 's1', ${SUBJECT}::jsonb, ${SPEC}::jsonb, '{}'::jsonb, '{}'::jsonb, now(), now(), 0)
    `.execute(env.db);
    await sql`
      INSERT INTO access_control (tenant_id, session_id, subject_type, subject_id, granted_by_subject, created_at)
      VALUES
        ('t1', 's1', 'user', 'alice', ${SUBJECT}::jsonb, now()),
        ('t1', 's1', 'tenant', 't1', ${SUBJECT}::jsonb, now())
    `.execute(env.db);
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

  it('backfills session viewer rows, maps tenant grants to user `*`, and reverts', async () => {
    if (env === undefined) {
      throw new Error('Postgres test environment not initialized');
    }
    await migrate('up');
    const migrated = await sql<Record<string, string>>`
      SELECT id, resource_type, resource_id, subject_type, subject_id, role
      FROM access_control
      ORDER BY subject_id
    `.execute(env.db);
    expect(migrated.rows).toEqual([
      expect.objectContaining({ resource_type: 'session', resource_id: 's1', subject_type: 'user', subject_id: '*' }),
      expect.objectContaining({
        resource_type: 'session',
        resource_id: 's1',
        subject_type: 'user',
        subject_id: 'alice',
      }),
    ]);
    for (const row of migrated.rows) {
      expect(row).toMatchObject({ role: 'session-viewer', id: expect.any(String) });
    }
    const grantedBy = await sql`
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'access_control' AND column_name = 'granted_by_subject'
    `.execute(env.db);
    expect(grantedBy.rows).toEqual([]);

    await migrate('down');
    const reverted = await sql<Record<string, unknown>>`
      SELECT session_id, subject_type, subject_id, granted_by_subject FROM access_control ORDER BY subject_id
    `.execute(env.db);
    const owner: unknown = JSON.parse(SUBJECT);
    expect(reverted.rows).toEqual([
      { session_id: 's1', subject_type: 'user', subject_id: 'alice', granted_by_subject: owner },
      { session_id: 's1', subject_type: 'tenant', subject_id: 't1', granted_by_subject: owner },
    ]);
  });
});
