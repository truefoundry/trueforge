import { sql, type Kysely } from 'kysely';

// Events keep the deferred wrapper label while context holds the resolved tool, so the wrapper's server is fixed here.
const DEFERRED_TOOLS_SERVER_NAME = 'deferred-tools';

/**
 * SQLite mirror of the Postgres system-tool server-name backfill.
 * Calls without matching source metadata stay unchanged.
 * A failed subagent also keeps that message on thread.done.
 */
export async function up<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await db.transaction().execute(async trx => {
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
              WHEN tool_call.value->'tool_info'->>'is_deferred' = 1 THEN ${sql.lit(DEFERRED_TOOLS_SERVER_NAME)}
              ELSE tool_call.value->'tool_info'->>'mcp_server_name'
            END
          ) AS server_name
        FROM thread_context_log AS context,
          json_each(context.body, '$.tool_calls') AS tool_call
        WHERE tool_call.value->'tool_info'->>'is_deferred' = 1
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
        '$.tool_calls',
        jsonb((
          SELECT json_group_array(
            json(
              CASE
                WHEN call.value->'tool_info'->>'type' = 'truefoundry-system'
                  AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
                  AND source.server_name IS NOT NULL
                THEN json_set(call.value, '$.tool_info.server_name', source.server_name)
                ELSE call.value
              END
            )
            ORDER BY CAST(call.key AS INTEGER)
          )
          FROM json_each(e.event, '$.tool_calls') AS call
          LEFT JOIN tool_sources AS source
            ON source.session_id = e.session_id
           AND source.turn_id = e.turn_id
           AND source.thread_id = json_extract(e.event, '$.thread_id')
           AND source.tool_call_id = call.value->>'id'
           AND source.function_name = call.value->'function'->>'name'
        ))
      )
      WHERE json_extract(e.event, '$.type') = 'model.message'
        AND json_type(e.event, '$.tool_calls') = 'array'
        AND EXISTS (
          SELECT 1
          FROM json_each(e.event, '$.tool_calls') AS call
          JOIN tool_sources AS source
            ON source.session_id = e.session_id
           AND source.turn_id = e.turn_id
           AND source.thread_id = json_extract(e.event, '$.thread_id')
           AND source.tool_call_id = call.value->>'id'
           AND source.function_name = call.value->'function'->>'name'
          WHERE call.value->'tool_info'->>'type' = 'truefoundry-system'
            AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
        )
    `.execute(trx);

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
              WHEN tool_call.value->'tool_info'->>'is_deferred' = 1 THEN ${sql.lit(DEFERRED_TOOLS_SERVER_NAME)}
              ELSE tool_call.value->'tool_info'->>'mcp_server_name'
            END
          ) AS server_name
        FROM thread_context_log AS context,
          json_each(context.body, '$.tool_calls') AS tool_call
        WHERE tool_call.value->'tool_info'->>'is_deferred' = 1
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
        '$.output.tool_calls',
        jsonb((
          SELECT json_group_array(
            json(
              CASE
                WHEN call.value->'tool_info'->>'type' = 'truefoundry-system'
                  AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
                  AND source.server_name IS NOT NULL
                THEN json_set(call.value, '$.tool_info.server_name', source.server_name)
                ELSE call.value
              END
            )
            ORDER BY CAST(call.key AS INTEGER)
          )
          FROM json_each(t.state, '$.output.tool_calls') AS call
          LEFT JOIN tool_sources AS source
            ON source.session_id = t.session_id
           AND source.turn_id = t.turn_id
           AND source.thread_id = json_extract(t.state, '$.output.thread_id')
           AND source.tool_call_id = call.value->>'id'
           AND source.function_name = call.value->'function'->>'name'
        ))
      )
      WHERE json_extract(t.state, '$.output.type') = 'model.message'
        AND json_type(t.state, '$.output.tool_calls') = 'array'
        AND EXISTS (
          SELECT 1
          FROM json_each(t.state, '$.output.tool_calls') AS call
          JOIN tool_sources AS source
            ON source.session_id = t.session_id
           AND source.turn_id = t.turn_id
           AND source.thread_id = json_extract(t.state, '$.output.thread_id')
           AND source.tool_call_id = call.value->>'id'
           AND source.function_name = call.value->'function'->>'name'
          WHERE call.value->'tool_info'->>'type' = 'truefoundry-system'
            AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
        )
    `.execute(trx);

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
              WHEN tool_call.value->'tool_info'->>'is_deferred' = 1 THEN ${sql.lit(DEFERRED_TOOLS_SERVER_NAME)}
              ELSE tool_call.value->'tool_info'->>'mcp_server_name'
            END
          ) AS server_name
        FROM thread_context_log AS context,
          json_each(context.body, '$.tool_calls') AS tool_call
        WHERE tool_call.value->'tool_info'->>'is_deferred' = 1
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
        '$.state.output.tool_calls',
        jsonb((
          SELECT json_group_array(
            json(
              CASE
                WHEN call.value->'tool_info'->>'type' = 'truefoundry-system'
                  AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
                  AND source.server_name IS NOT NULL
                THEN json_set(call.value, '$.tool_info.server_name', source.server_name)
                ELSE call.value
              END
            )
            ORDER BY CAST(call.key AS INTEGER)
          )
          FROM json_each(e.event, '$.state.output.tool_calls') AS call
          LEFT JOIN tool_sources AS source
            ON source.session_id = e.session_id
           AND source.turn_id = e.turn_id
           AND source.thread_id = json_extract(e.event, '$.state.output.thread_id')
           AND source.tool_call_id = call.value->>'id'
           AND source.function_name = call.value->'function'->>'name'
        ))
      )
      WHERE json_extract(e.event, '$.type') = 'thread.done'
        AND json_extract(e.event, '$.state.output.type') = 'model.message'
        AND json_type(e.event, '$.state.output.tool_calls') = 'array'
        AND EXISTS (
          SELECT 1
          FROM json_each(e.event, '$.state.output.tool_calls') AS call
          JOIN tool_sources AS source
            ON source.session_id = e.session_id
           AND source.turn_id = e.turn_id
           AND source.thread_id = json_extract(e.event, '$.state.output.thread_id')
           AND source.tool_call_id = call.value->>'id'
           AND source.function_name = call.value->'function'->>'name'
          WHERE call.value->'tool_info'->>'type' = 'truefoundry-system'
            AND NULLIF(call.value->'tool_info'->>'server_name', '') IS NULL
        )
    `.execute(trx);
  });
}

export function down(db: Kysely<unknown>): Promise<void> {
  void db;
  return Promise.reject(new Error('20261204_000001_system_tool_server_name is an irreversible data backfill'));
}
