import { type Kysely, sql } from 'kysely';

/**
 * Moves Auto routing from the top level under `models`, next to the model allowlist. Rows missing a
 * switch get its default, so every row has the full shape after `up`.
 * Mirrors db/postgres/migrations/20261215_000001_models_auto_routing.ts.
 * `json()` wraps each COALESCE result so nested objects embed as JSON rather than strings.
 */
export async function up<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      UPDATE configuration
      SET manifest = jsonb(json_object(
        'web_search', json(COALESCE(json_extract(manifest, '$.web_search'), '{"enabled":true}')),
        'memory', json(COALESCE(json_extract(manifest, '$.memory'), '{"enabled":true}')),
        'models', json_object(
          'names', json(COALESCE(json_extract(manifest, '$.models.names'), '[]')),
          'auto_routing', json(COALESCE(
            json_extract(manifest, '$.auto_model_routing'),
            json_extract(manifest, '$.models.auto_routing'),
            '{"enabled":false,"candidate_models":[]}'
          ))
        )
      ))
    `.execute(trx);
  });
}

/** Restores the top-level Auto key and the names-only `models` object. */
export async function down<TDatabase>(db: Kysely<TDatabase>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`
      UPDATE configuration
      SET manifest = jsonb(json_object(
        'web_search', json(COALESCE(json_extract(manifest, '$.web_search'), '{"enabled":true}')),
        'memory', json(COALESCE(json_extract(manifest, '$.memory'), '{"enabled":true}')),
        'auto_model_routing', json(COALESCE(
          json_extract(manifest, '$.models.auto_routing'),
          '{"enabled":false,"candidate_models":[]}'
        )),
        'models', json_object(
          'names', json(COALESCE(json_extract(manifest, '$.models.names'), '[]'))
        )
      ))
    `.execute(trx);
  });
}
