import { sql } from 'kysely';

import { PostgresAccessControlStore } from '../../../../src/db/postgres/access-control-store/PostgresAccessControlStore';
import { PostgresArtifactStore } from '../../../../src/db/postgres/artifact-store/PostgresArtifactStore';
import { runArtifactStoreContractSuite } from '../../artifactStoreContractSuite';
import { createPostgresTestDatabase, type PostgresTestDatabase } from '../testDatabase';

const describePg = process.env['PG_STORE_TESTS_ENABLED'] === '1' ? describe : describe.skip;

describePg('PostgresArtifactStore (IArtifactStore contract)', () => {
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
      await sql`TRUNCATE TABLE artifact, artifact_version, access_control`.execute(env.db);
    }
  });

  function getDb() {
    if (env === undefined) {
      throw new Error('Postgres test environment not initialized');
    }
    return env.db;
  }

  runArtifactStoreContractSuite({
    getStore: () => new PostgresArtifactStore(getDb()),
    getAccessControlStore: () => new PostgresAccessControlStore(getDb()),
    clearLatestFileMetadata: async id => {
      await getDb().updateTable('artifact').set({ latest_file_metadata: null }).where('id', '=', id).execute();
    },
  });
});
