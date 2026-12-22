import { sql } from 'kysely';

import { down, up } from '../../../../src/db/postgres/migrations/20261222_000001_channel_self_subscribe';
import { createPostgresTestDatabase, type PostgresTestDatabase } from '../testDatabase';

const describePg = process.env['PG_STORE_TESTS_ENABLED'] === '1' ? describe : describe.skip;
const PREVIOUS_MIGRATION = '20261215_000001_channel_subscription';
const SUBJECT = JSON.stringify({ subject_id: 'u', subject_type: 'user', subject_display_name: 'U' });
const MANIFEST = {
  type: 'slack',
  app_id: 'A0APP',
  team_id: 'T0TEAM',
  signing_secret: 'test-signing-secret',
  bot_token: 'xoxb-test',
  continues_conversation: true,
};

describePg('Postgres channel self_subscribe migration', () => {
  let env: PostgresTestDatabase | undefined;

  beforeEach(async () => {
    env = await createPostgresTestDatabase(PREVIOUS_MIGRATION);
    if (env === undefined) {
      throw new Error('Postgres test environment unavailable despite globalSetup probe');
    }
    await sql`
      INSERT INTO agent (id, tenant_id, name, description, manifest, external_id, created_by_subject, created_at, updated_at)
      VALUES ('agent-1', 'tenant-1', 'support', '', '{}'::jsonb, NULL, ${SUBJECT}::jsonb, now(), now())
    `.execute(env.db);
    await sql`
      INSERT INTO channel (
        id, tenant_id, type, agent_id, agent_name, external_ref, manifest, status, created_by_subject, created_at, updated_at
      ) VALUES (
        'channel-1', 'tenant-1', 'slack', 'agent-1', 'support', 'A0APP',
        ${JSON.stringify({ ...MANIFEST, status: 'paused' })}::jsonb, 'paused', ${SUBJECT}::jsonb, now(), now()
      )
    `.execute(env.db);
  }, 120_000);

  afterEach(async () => {
    await env?.teardown();
  });

  async function readChannel(): Promise<{ manifest: unknown; status: string; self_subscribe: boolean | undefined }> {
    if (env === undefined) {
      throw new Error('Postgres test environment not initialized');
    }
    const result = await sql<{ manifest: unknown; status: string; self_subscribe: boolean | undefined }>`
      SELECT * FROM channel WHERE id = 'channel-1'
    `.execute(env.db);
    const [row] = result.rows;
    if (row === undefined) {
      throw new Error('expected the seeded channel');
    }
    return { manifest: row.manifest, status: row.status, self_subscribe: row.self_subscribe };
  }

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

  it('moves status out of the manifest, keeps the status column, and starts self_subscribe off', async () => {
    await migrate('up');
    expect(await readChannel()).toEqual({ manifest: MANIFEST, status: 'paused', self_subscribe: false });

    await migrate('down');
    expect(await readChannel()).toEqual({
      manifest: { ...MANIFEST, status: 'paused' },
      status: 'paused',
      self_subscribe: undefined,
    });
  });
});
