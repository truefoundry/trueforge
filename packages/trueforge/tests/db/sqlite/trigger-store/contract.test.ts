import { SqliteAgentStore } from '../../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteSessionStore } from '../../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteTriggerStore } from '../../../../src/db/sqlite/trigger-store/SqliteTriggerStore';
import { runTriggerStoreContractSuite } from '../../triggerStoreContractSuite';
import { createSqliteTestDatabase, type SqliteTestDatabase } from '../testDatabase';

describe('SqliteTriggerStore (contract)', () => {
  let env: SqliteTestDatabase;

  beforeEach(async () => {
    env = await createSqliteTestDatabase();
  }, 120_000);

  afterEach(async () => {
    await env?.teardown();
  });

  runTriggerStoreContractSuite({
    getAgentStore: () => new SqliteAgentStore(env.db),
    getTriggerStore: () => new SqliteTriggerStore(env.db),
    getSessionStore: () => new SqliteSessionStore(env.db),
  });
});
