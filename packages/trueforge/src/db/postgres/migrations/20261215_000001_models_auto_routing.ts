import { sql, type Kysely } from 'kysely';

/**
 * Moves Auto routing from the top level under `models`, next to the model allowlist. Rows missing a
 * switch get its default, so every row has the full shape after `up`.
 */
export async function up<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`
    UPDATE configuration
    SET manifest = jsonb_build_object(
      'web_search', COALESCE(manifest -> 'web_search', '{"enabled":true}'::jsonb),
      'memory', COALESCE(manifest -> 'memory', '{"enabled":true}'::jsonb),
      'models', jsonb_build_object(
        'names', COALESCE(manifest -> 'models' -> 'names', '[]'::jsonb),
        'auto_routing', COALESCE(
          manifest -> 'auto_model_routing',
          manifest -> 'models' -> 'auto_routing',
          '{"enabled":false,"candidate_models":[]}'::jsonb
        )
      )
    )
  `.execute(db);
}

/** Restores the top-level Auto key and the names-only `models` object. */
export async function down<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`
    UPDATE configuration
    SET manifest = jsonb_build_object(
      'web_search', COALESCE(manifest -> 'web_search', '{"enabled":true}'::jsonb),
      'memory', COALESCE(manifest -> 'memory', '{"enabled":true}'::jsonb),
      'auto_model_routing', COALESCE(
        manifest -> 'models' -> 'auto_routing',
        '{"enabled":false,"candidate_models":[]}'::jsonb
      ),
      'models', jsonb_build_object('names', COALESCE(manifest -> 'models' -> 'names', '[]'::jsonb))
    )
  `.execute(db);
}
