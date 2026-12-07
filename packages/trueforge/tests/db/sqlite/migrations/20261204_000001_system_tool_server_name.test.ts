import { ModelMessageEventSchema, ThreadDoneEventSchema } from '@truefoundry/trueforge-core/core';
import { sql } from 'kysely';

import { createSqliteDb } from '../../../../src/db/sqlite/client';
import { up } from '../../../../src/db/sqlite/migrations/20261204_000001_system_tool_server_name';
import {
  internalToolCallContext,
  legacyModelMessage,
  legacySubagentThreadDone,
  textOnlyThreadDone,
} from '../../migrations/systemToolServerNameFixtures';

describe('SQLite system-tool server-name migration', () => {
  it('backfills historical event and turn output from internal context only', async () => {
    const db = createSqliteDb(':memory:');

    try {
      await sql`CREATE TABLE session_event (session_id TEXT, turn_id TEXT, event_id TEXT, event BLOB NOT NULL)`.execute(
        db,
      );
      await sql`CREATE TABLE turn (session_id TEXT, turn_id TEXT, state BLOB NOT NULL)`.execute(db);
      await sql`
        CREATE TABLE thread_context_log (
          session_id TEXT, turn_id TEXT, thread_id TEXT, body BLOB NOT NULL
        )
      `.execute(db);

      const eventJson = JSON.stringify(legacyModelMessage);
      const contextJson = JSON.stringify(internalToolCallContext);
      const threadDoneJson = JSON.stringify(legacySubagentThreadDone);
      const textOnlyJson = JSON.stringify(textOnlyThreadDone);
      await sql`
        INSERT INTO session_event (session_id, turn_id, event_id, event)
        VALUES
          ('session-1', 'turn-1', 'message-1', jsonb(${eventJson})),
          ('session-1', 'turn-1', 'thread-done-1', jsonb(${threadDoneJson})),
          ('session-1', 'turn-1', 'thread-done-text', jsonb(${textOnlyJson}))
      `.execute(db);
      await sql`
        INSERT INTO turn (session_id, turn_id, state)
        VALUES ('session-1', 'turn-1', jsonb(${JSON.stringify({ status: 'done', output: legacyModelMessage })}))
      `.execute(db);
      await sql`
        INSERT INTO thread_context_log (session_id, turn_id, thread_id, body)
        VALUES
          ('session-1', 'turn-1', 'main', jsonb(${contextJson})),
          ('session-1', 'turn-1', 'sub-1', jsonb(${contextJson}))
      `.execute(db);

      await up(db);
      await up(db);

      const eventRows = await sql<{ event_json: string }>`
        SELECT json(event) AS event_json FROM session_event WHERE event_id = 'message-1'
      `.execute(db);
      const eventRow = eventRows.rows[0];
      if (eventRow === undefined) {
        throw new Error('Expected migrated session event');
      }

      const stateRows = await sql<{ output_json: string }>`
        SELECT json_extract(state, '$.output') AS output_json FROM turn WHERE turn_id = 'turn-1'
      `.execute(db);
      const stateRow = stateRows.rows[0];
      if (stateRow === undefined) {
        throw new Error('Expected migrated turn output');
      }

      const threadDoneRows = await sql<{ event_json: string }>`
        SELECT json(event) AS event_json FROM session_event WHERE event_id = 'thread-done-1'
      `.execute(db);
      const threadDoneRow = threadDoneRows.rows[0];
      if (threadDoneRow === undefined) {
        throw new Error('Expected migrated thread.done event');
      }
      const textOnlyRows = await sql<{ event_json: string }>`
        SELECT json(event) AS event_json FROM session_event WHERE event_id = 'thread-done-text'
      `.execute(db);
      const textOnlyRow = textOnlyRows.rows[0];
      if (textOnlyRow === undefined) {
        throw new Error('Expected unchanged text-only thread.done event');
      }

      const event = ModelMessageEventSchema.parse(JSON.parse(eventRow.event_json));
      const output = ModelMessageEventSchema.parse(JSON.parse(stateRow.output_json));
      const threadDone = ThreadDoneEventSchema.parse(JSON.parse(threadDoneRow.event_json));
      if (threadDone.state.status !== 'error' || threadDone.state.output === undefined) {
        throw new Error('Expected subagent error output');
      }
      const textOnly = ThreadDoneEventSchema.parse(JSON.parse(textOnlyRow.event_json));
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
    } finally {
      await db.destroy();
    }
  });
});
