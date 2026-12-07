import type { Kysely, Selectable, Transaction } from 'kysely';
import type { DecisionModelRecord, IDecisionModelStore, UpsertDecisionModelInput } from '../../decisionModelStore';
import { json, now } from '../sqlExpressions';
import type { Database, DecisionModelTable } from '../types';

function toRecord(row: Selectable<DecisionModelTable>): DecisionModelRecord {
  return {
    tenant_id: row.tenant_id,
    manifest: row.manifest,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export class PostgresDecisionModelStore implements IDecisionModelStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getDecisionModel(
    tenantId: string,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db.selectFrom('decision_model').selectAll().where('tenant_id', '=', tenantId).executeTakeFirst();
    return row ? toRecord(row) : undefined;
  }

  async upsertDecisionModel(
    input: UpsertDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord> {
    const db = transaction ?? this.#db;
    const row = await db
      .insertInto('decision_model')
      .values({
        tenant_id: input.tenant_id,
        manifest: json(input.manifest),
        created_at: now(),
        updated_at: now(),
      })
      .onConflict(oc =>
        oc.column('tenant_id').doUpdateSet({
          manifest: json(input.manifest),
          updated_at: now(),
        }),
      )
      .returningAll()
      .executeTakeFirstOrThrow();
    return toRecord(row);
  }
}
