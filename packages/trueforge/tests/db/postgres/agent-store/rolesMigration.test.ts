import { AgentSpecSchema, SubjectSchema } from '@truefoundry/trueforge-core/agent-session';
import { sql } from 'kysely';

import { PostgresAgentStore } from '../../../../src/db/postgres/agent-store/PostgresAgentStore';
import { createPostgresTestDatabase, type PostgresTestDatabase } from '../testDatabase';

const describePg = process.env['PG_STORE_TESTS_ENABLED'] === '1' ? describe : describe.skip;
const CREATED_BY_SUBJECT = SubjectSchema.parse({
  subject_id: 'tester',
  subject_type: 'user',
  subject_display_name: 'tester',
});

describePg('PostgresAgentStore roles migration queries', () => {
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

  it('lists agents with an external id and unmigrated roles across tenants, until they are marked migrated', async () => {
    if (env === undefined) {
      throw new Error('Postgres test environment not initialized');
    }
    await sql`TRUNCATE TABLE agent CASCADE`.execute(env.db);
    const store = new PostgresAgentStore(env.db);
    const create = (input: { tenant_id: string; name: string; external_id: string | null }) =>
      store.createAgent({
        ...input,
        created_by_subject: CREATED_BY_SUBJECT,
        description: '',
        manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
      });
    const first = await create({ tenant_id: 'default', name: 'first', external_id: 'ag_1' });
    const second = await create({ tenant_id: 'other', name: 'second', external_id: 'ag_2' });
    await create({ tenant_id: 'default', name: 'local', external_id: null });

    const listed = await store.listAgentsWithUnmigratedRoles({ limit: 10 });
    expect(listed).toEqual(
      [first, second].map(agent => ({ id: agent.id, tenant_id: agent.tenant_id, external_id: agent.external_id })),
    );
    expect(await store.listAgentsWithUnmigratedRoles({ limit: 1 })).toHaveLength(1);

    await store.markAgentRolesMigrated({ ids: [first.id] });
    await store.markAgentRolesMigrated({ ids: [] });

    expect((await store.listAgentsWithUnmigratedRoles({ limit: 10 })).map(agent => agent.id)).toEqual([second.id]);
  });
});
