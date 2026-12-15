import { sql } from 'kysely';

import { PostgresAccessControlStore } from '../../../../src/db/postgres/access-control-store/PostgresAccessControlStore';
import { PostgresSessionStore } from '../../../../src/db/postgres/session-store/PostgresSessionStore';
import { newId } from '../../../../src/utils/id';
import { runAccessControlStoreContractSuite, sessionSeeding } from '../../accessControlStoreContractSuite';
import { createPostgresTestDatabase, type PostgresTestDatabase } from '../testDatabase';

const describePg = process.env['PG_STORE_TESTS_ENABLED'] === '1' ? describe : describe.skip;

describePg('PostgresAccessControlStore (IAccessControlStore contract)', () => {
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
      await sql`TRUNCATE TABLE access_control, session RESTART IDENTITY CASCADE`.execute(env.db);
    }
  });

  runAccessControlStoreContractSuite(() => {
    if (env === undefined) {
      throw new Error('Postgres test environment not initialized');
    }
    const { db } = env;
    return {
      store: new PostgresAccessControlStore(db),
      withTransaction: callback => db.transaction().execute(callback),
      ...sessionSeeding(new PostgresSessionStore(db)),
      async seedRoleGrant(grant) {
        await db
          .insertInto('access_control')
          .values({ id: newId(), ...grant, created_at: new Date() })
          .execute();
      },
    };
  });
});
