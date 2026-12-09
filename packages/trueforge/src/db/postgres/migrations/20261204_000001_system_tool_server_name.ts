import { sql, type Kysely } from 'kysely';

// Events keep the deferred wrapper label while context holds the resolved tool, so the wrapper's server is fixed here.
const DEFERRED_TOOLS_SERVER_NAME = 'deferred-tools';

/**
 * Backfill system-tool server names from the internal tool-call metadata
 * retained in thread context. Calls without matching source metadata stay unchanged.
 * A failed subagent also keeps that message on thread.done.
 */
export async function up<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  // The shared pool aborts any statement after 60s. Each backfill below rewrites stored
  // messages, so this transaction allows 10 minutes per statement.
  await sql`SET LOCAL statement_timeout = '10min'`.execute(db);

  await sql`
    WITH tool_sources AS (
      SELECT
        context.session_id,
        context.turn_id,
        context.thread_id,
        tool_call.value->>'id' AS tool_call_id,
        tool_call.value->'function'->>'name' AS function_name,
        MIN(
          CASE
            WHEN tool_call.value->'tool_info'->>'is_deferred' = 'true' THEN ${sql.lit(DEFERRED_TOOLS_SERVER_NAME)}
            ELSE tool_call.value->'tool_info'->>'mcp_server_name'
          END
        ) AS server_name
      FROM thread_context_log AS context
      CROSS JOIN LATERAL jsonb_array_elements(context.body->'tool_calls') AS tool_call(value)
      WHERE tool_call.value->'tool_info'->>'is_deferred' = 'true'
        OR (
          tool_call.value->'tool_info'->>'type' = 'truefoundry-system'
          AND NULLIF(tool_call.value->'tool_info'->>'mcp_server_name', '') IS NOT NULL
        )
      GROUP BY context.session_id, context.turn_id, context.thread_id,
        tool_call.value->>'id', tool_call.value->'function'->>'name'
    )
    UPDATE session_event AS e
    SET event = jsonb_set(
      e.event,
      '{tool_calls}',
      (
        SELECT jsonb_agg(
          CASE
            WHEN call.value->'tool_info'->>'type' = 'truefoundry-system'
              AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
              AND source.server_name IS NOT NULL
            THEN jsonb_set(
              call.value,
              '{tool_info,server_name}',
              to_jsonb(source.server_name),
              true
            )
            ELSE call.value
          END
          ORDER BY call.ordinality
        )
        FROM jsonb_array_elements(e.event->'tool_calls') WITH ORDINALITY AS call(value, ordinality)
        LEFT JOIN tool_sources AS source
          ON source.session_id = e.session_id
         AND source.turn_id = e.turn_id
         AND source.thread_id = e.event->>'thread_id'
         AND source.tool_call_id = call.value->>'id'
         AND source.function_name = call.value->'function'->>'name'
      ),
      true
    )
    WHERE e.event->>'type' = 'model.message'
      AND jsonb_typeof(e.event->'tool_calls') = 'array'
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(e.event->'tool_calls') AS call(value)
        JOIN tool_sources AS source
          ON source.session_id = e.session_id
         AND source.turn_id = e.turn_id
         AND source.thread_id = e.event->>'thread_id'
         AND source.tool_call_id = call.value->>'id'
         AND source.function_name = call.value->'function'->>'name'
        WHERE call.value->'tool_info'->>'type' = 'truefoundry-system'
          AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
      )
  `.execute(db);

  await sql`
    WITH tool_sources AS (
      SELECT
        context.session_id,
        context.turn_id,
        context.thread_id,
        tool_call.value->>'id' AS tool_call_id,
        tool_call.value->'function'->>'name' AS function_name,
        MIN(
          CASE
            WHEN tool_call.value->'tool_info'->>'is_deferred' = 'true' THEN ${sql.lit(DEFERRED_TOOLS_SERVER_NAME)}
            ELSE tool_call.value->'tool_info'->>'mcp_server_name'
          END
        ) AS server_name
      FROM thread_context_log AS context
      CROSS JOIN LATERAL jsonb_array_elements(context.body->'tool_calls') AS tool_call(value)
      WHERE tool_call.value->'tool_info'->>'is_deferred' = 'true'
        OR (
          tool_call.value->'tool_info'->>'type' = 'truefoundry-system'
          AND NULLIF(tool_call.value->'tool_info'->>'mcp_server_name', '') IS NOT NULL
        )
      GROUP BY context.session_id, context.turn_id, context.thread_id,
        tool_call.value->>'id', tool_call.value->'function'->>'name'
    )
    UPDATE turn AS t
    SET state = jsonb_set(
      t.state,
      '{output,tool_calls}',
      (
        SELECT jsonb_agg(
          CASE
            WHEN call.value->'tool_info'->>'type' = 'truefoundry-system'
              AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
              AND source.server_name IS NOT NULL
            THEN jsonb_set(
              call.value,
              '{tool_info,server_name}',
              to_jsonb(source.server_name),
              true
            )
            ELSE call.value
          END
          ORDER BY call.ordinality
        )
        FROM jsonb_array_elements(t.state->'output'->'tool_calls') WITH ORDINALITY AS call(value, ordinality)
        LEFT JOIN tool_sources AS source
          ON source.session_id = t.session_id
         AND source.turn_id = t.turn_id
         AND source.thread_id = t.state->'output'->>'thread_id'
         AND source.tool_call_id = call.value->>'id'
         AND source.function_name = call.value->'function'->>'name'
      ),
      true
    )
    WHERE t.state->'output'->>'type' = 'model.message'
      AND jsonb_typeof(t.state->'output'->'tool_calls') = 'array'
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(t.state->'output'->'tool_calls') AS call(value)
        JOIN tool_sources AS source
          ON source.session_id = t.session_id
         AND source.turn_id = t.turn_id
         AND source.thread_id = t.state->'output'->>'thread_id'
         AND source.tool_call_id = call.value->>'id'
         AND source.function_name = call.value->'function'->>'name'
        WHERE call.value->'tool_info'->>'type' = 'truefoundry-system'
          AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
      )
  `.execute(db);

  await sql`
    WITH tool_sources AS (
      SELECT
        context.session_id,
        context.turn_id,
        context.thread_id,
        tool_call.value->>'id' AS tool_call_id,
        tool_call.value->'function'->>'name' AS function_name,
        MIN(
          CASE
            WHEN tool_call.value->'tool_info'->>'is_deferred' = 'true' THEN ${sql.lit(DEFERRED_TOOLS_SERVER_NAME)}
            ELSE tool_call.value->'tool_info'->>'mcp_server_name'
          END
        ) AS server_name
      FROM thread_context_log AS context
      CROSS JOIN LATERAL jsonb_array_elements(context.body->'tool_calls') AS tool_call(value)
      WHERE tool_call.value->'tool_info'->>'is_deferred' = 'true'
        OR (
          tool_call.value->'tool_info'->>'type' = 'truefoundry-system'
          AND NULLIF(tool_call.value->'tool_info'->>'mcp_server_name', '') IS NOT NULL
        )
      GROUP BY context.session_id, context.turn_id, context.thread_id,
        tool_call.value->>'id', tool_call.value->'function'->>'name'
    )
    UPDATE session_event AS e
    SET event = jsonb_set(
      e.event,
      '{state,output,tool_calls}',
      (
        SELECT jsonb_agg(
          CASE
            WHEN call.value->'tool_info'->>'type' = 'truefoundry-system'
              AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
              AND source.server_name IS NOT NULL
            THEN jsonb_set(
              call.value,
              '{tool_info,server_name}',
              to_jsonb(source.server_name),
              true
            )
            ELSE call.value
          END
          ORDER BY call.ordinality
        )
        FROM jsonb_array_elements(e.event->'state'->'output'->'tool_calls') WITH ORDINALITY AS call(value, ordinality)
        LEFT JOIN tool_sources AS source
          ON source.session_id = e.session_id
         AND source.turn_id = e.turn_id
         AND source.thread_id = e.event->'state'->'output'->>'thread_id'
         AND source.tool_call_id = call.value->>'id'
         AND source.function_name = call.value->'function'->>'name'
      ),
      true
    )
    WHERE e.event->>'type' = 'thread.done'
      AND e.event->'state'->'output'->>'type' = 'model.message'
      AND jsonb_typeof(e.event->'state'->'output'->'tool_calls') = 'array'
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(e.event->'state'->'output'->'tool_calls') AS call(value)
        JOIN tool_sources AS source
          ON source.session_id = e.session_id
         AND source.turn_id = e.turn_id
         AND source.thread_id = e.event->'state'->'output'->>'thread_id'
         AND source.tool_call_id = call.value->>'id'
         AND source.function_name = call.value->'function'->>'name'
        WHERE call.value->'tool_info'->>'type' = 'truefoundry-system'
          AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
      )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  throw new Error('20261204_000001_system_tool_server_name is an irreversible data backfill');
}
