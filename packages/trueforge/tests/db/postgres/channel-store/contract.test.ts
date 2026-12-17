import { sql } from 'kysely';

import { PostgresAgentStore } from '../../../../src/db/postgres/agent-store/PostgresAgentStore';
import { PostgresChannelStore } from '../../../../src/db/postgres/channel-store/PostgresChannelStore';
import { PostgresSessionStore } from '../../../../src/db/postgres/session-store/PostgresSessionStore';
import { runChannelStoreContractSuite } from '../../channelStoreContractSuite';
import { createPostgresTestDatabase, type PostgresTestDatabase } from '../testDatabase';

const describePg = process.env['PG_STORE_TESTS_ENABLED'] === '1' ? describe : describe.skip;

describePg('PostgresChannelStore (contract)', () => {
  let env: PostgresTestDatabase | undefined;

  beforeAll(async () => {
    env = await createPostgresTestDatabase();
    if (env === undefined) {
      throw new Error('Postgres test environment unavailable despite globalSetup probe');
    }
  }, 120_000);

  afterAll(async () => {
    await env?.teardown();
  });

  beforeEach(async () => {
    if (env !== undefined) {
      await sql`TRUNCATE TABLE agent CASCADE`.execute(env.db);
    }
  });

  runChannelStoreContractSuite({
    getAgentStore: () => {
      if (env === undefined) {
        throw new Error('Postgres test environment not initialized');
      }
      return new PostgresAgentStore(env.db);
    },
    getChannelStore: () => {
      if (env === undefined) {
        throw new Error('Postgres test environment not initialized');
      }
      return new PostgresChannelStore(env.db);
    },
    getWithTransaction: () => {
      const db = env?.db;
      if (db === undefined) {
        throw new Error('Postgres test environment not initialized');
      }
      return callback => db.transaction().execute(callback);
    },
    getSessionStore: () => {
      if (env === undefined) {
        throw new Error('Postgres test environment not initialized');
      }
      return new PostgresSessionStore(env.db);
    },
  });
});
