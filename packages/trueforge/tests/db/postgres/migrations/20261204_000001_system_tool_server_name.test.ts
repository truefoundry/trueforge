import { ModelMessageEventSchema, ThreadDoneEventSchema } from '@truefoundry/trueforge-core/core';
import { sql } from 'kysely';

import { up } from '../../../../src/db/postgres/migrations/20261204_000001_system_tool_server_name';
import {
  internalToolCallContext,
  legacyModelMessage,
  legacySubagentThreadDone,
  textOnlyThreadDone,
} from '../../migrations/systemToolServerNameFixtures';
import { createPostgresTestDatabase, type PostgresTestDatabase } from '../testDatabase';

const describePg = process.env['PG_STORE_TESTS_ENABLED'] === '1' ? describe : describe.skip;
const PREVIOUS_MIGRATION = '20260728_000001_session_store';

describePg('Postgres system-tool server-name migration', () => {
  let env: PostgresTestDatabase | undefined;

  beforeEach(async () => {
    env = await createPostgresTestDatabase(PREVIOUS_MIGRATION);
    if (env === undefined) {
      throw new Error('Postgres test environment unavailable despite globalSetup probe');
    }

    const eventJson = JSON.stringify(legacyModelMessage);
    const contextJson = JSON.stringify(internalToolCallContext);
    const stateJson = JSON.stringify({ status: 'done', output: legacyModelMessage });
    await sql`
      INSERT INTO session (
        tenant_id, session_id, agent_spec, last_activity_timestamp_ms, created_at, updated_at
      ) VALUES ('tenant-1', 'session-1', '{}'::jsonb, 0, now(), now())
    `.execute(env.db);
    await sql`
      INSERT INTO turn (
        tenant_id, session_id, turn_id, first_turn_id, ancestor_ids, input, state, checkpoint, created_at, updated_at
      ) VALUES (
        'tenant-1', 'session-1', 'turn-1', 'turn-1', '{}'::text[], '[]'::jsonb,
        ${stateJson}::jsonb, '{}'::jsonb, now(), now()
      )
    `.execute(env.db);
    const threadDoneJson = JSON.stringify(legacySubagentThreadDone);
    const textOnlyJson = JSON.stringify(textOnlyThreadDone);
    await sql`
      INSERT INTO session_event (tenant_id, session_id, turn_id, event_id, event, created_at)
      VALUES
        ('tenant-1', 'session-1', 'turn-1', 'message-1', ${eventJson}::jsonb, now()),
        ('tenant-1', 'session-1', 'turn-1', 'thread-done-1', ${threadDoneJson}::jsonb, now()),
        ('tenant-1', 'session-1', 'turn-1', 'thread-done-text', ${textOnlyJson}::jsonb, now())
    `.execute(env.db);
    await sql`
      INSERT INTO thread_context_log (tenant_id, session_id, thread_id, turn_id, body, created_at)
      VALUES
        ('tenant-1', 'session-1', 'main', 'turn-1', ${contextJson}::jsonb, now()),
        ('tenant-1', 'session-1', 'sub-1', 'turn-1', ${contextJson}::jsonb, now())
    `.execute(env.db);
  }, 120_000);

  afterEach(async () => {
    await env?.teardown();
  });

  it('backfills historical event and turn output from internal context only', async () => {
    if (env === undefined) {
      throw new Error('Postgres test environment not initialized');
    }

    await env.db.transaction().execute(transaction => up(transaction));
    await env.db.transaction().execute(transaction => up(transaction));

    const eventRows = await sql<{ event: unknown }>`
      SELECT event FROM session_event WHERE event_id = 'message-1'
    `.execute(env.db);
    const eventRow = eventRows.rows[0];
    if (eventRow === undefined) {
      throw new Error('Expected migrated session event');
    }

    const stateRows = await sql<{ output: unknown }>`
      SELECT state->'output' AS output FROM turn WHERE turn_id = 'turn-1'
    `.execute(env.db);
    const stateRow = stateRows.rows[0];
    if (stateRow === undefined) {
      throw new Error('Expected migrated turn output');
    }

    const threadDoneRows = await sql<{ event: unknown }>`
      SELECT event FROM session_event WHERE event_id = 'thread-done-1'
    `.execute(env.db);
    const threadDoneRow = threadDoneRows.rows[0];
    if (threadDoneRow === undefined) {
      throw new Error('Expected migrated thread.done event');
    }
    const textOnlyRows = await sql<{ event: unknown }>`
      SELECT event FROM session_event WHERE event_id = 'thread-done-text'
    `.execute(env.db);
    const textOnlyRow = textOnlyRows.rows[0];
    if (textOnlyRow === undefined) {
      throw new Error('Expected unchanged text-only thread.done event');
    }

    const event = ModelMessageEventSchema.parse(eventRow.event);
    const output = ModelMessageEventSchema.parse(stateRow.output);
    const threadDone = ThreadDoneEventSchema.parse(threadDoneRow.event);
    if (threadDone.state.status !== 'error' || threadDone.state.output === undefined) {
      throw new Error('Expected subagent error output');
    }
    const textOnly = ThreadDoneEventSchema.parse(textOnlyRow.event);
    if (textOnly.state.status !== 'done') {
      throw new Error('Expected a finished subagent reply');
    }
    expect(textOnly.state.output).toEqual(textOnlyThreadDone.state.output);

    for (const modelMessage of [event, output, threadDone.state.output]) {
      expect(modelMessage.tool_calls?.map(toolCall => toolCall.tool_info)).toEqual([
        {
          type: 'truefoundry-system',
          name: 'update_current_session',
          server_name: 'trueforge:mcp',
        },
        {
          type: 'truefoundry-system',
          name: 'create_sub_agent',
          server_name: 'sub_agents',
        },
        { type: 'truefoundry-system', name: 'call_tool', server_name: 'deferred-tools' },
        { type: 'mcp', server_id: 'github-id', server_name: 'github', name: 'create_issue' },
      ]);
    }
  });
});
