import type { ExpressionBuilder, Kysely, Transaction } from 'kysely';
import type { DecisionModelManifest } from '../../../schemas/decisionModel';
import type { DecisionModelRecord, IDecisionModelStore, UpsertDecisionModelInput } from '../../decisionModelStore';
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

/** Projects JSONB manifest via JSON_RESULT_COLUMNS. */
function recordColumns(eb: ExpressionBuilder<Database, 'decision_model'>) {
  return [
    'tenant_id' as const,
    jsonText<DecisionModelManifest>(eb.ref('manifest')).as('manifest'),
    'created_at' as const,
    'updated_at' as const,
  ];
}

export class SqliteDecisionModelStore implements IDecisionModelStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getDecisionModel(
    tenantId: string,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const db = transaction ?? this.#db;
    return await db
      .selectFrom('decision_model')
      .select(recordColumns)
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();
  }

  async upsertDecisionModel(
    input: UpsertDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord> {
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
    return await db
      .insertInto('decision_model')
      .values({
        tenant_id: input.tenant_id,
        manifest: jsonbBind(input.manifest),
        created_at: timestamp,
        updated_at: timestamp,
      })
      .onConflict(oc =>
        oc.column('tenant_id').doUpdateSet({
          manifest: jsonbBind(input.manifest),
          updated_at: timestamp,
        }),
      )
      .returning(recordColumns)
      .executeTakeFirstOrThrow();
  }
}
