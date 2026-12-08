import { sql, type ExpressionBuilder, type Kysely, type Transaction } from 'kysely';
import type { DecisionModelManifest } from '../../../schemas/decisionModel';
import {
  DecisionModelNameConflictError,
  type CreateDecisionModelInput,
  type DecisionModelRecord,
  type DeleteDecisionModelInput,
  type GetDecisionModelInput,
  type IDecisionModelStore,
  type ListDecisionModelsInput,
  type SetDefaultDecisionModelInput,
  type UpsertDecisionModelInput,
} from '../../decisionModelStore';
import { isUniqueViolation } from '../client';
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

/** Projects JSONB manifest via JSON_RESULT_COLUMNS. */
function recordColumns(eb: ExpressionBuilder<Database, 'decision_model'>) {
  return [
    'tenant_id' as const,
    'name' as const,
    'is_default' as const,
    jsonText<DecisionModelManifest>(eb.ref('manifest')).as('manifest'),
    'created_at' as const,
    'updated_at' as const,
  ];
}

interface DecisionModelRow {
  tenant_id: string;
  name: string;
  is_default: number;
  manifest: DecisionModelManifest;
  created_at: string;
  updated_at: string;
}

function toRecord(row: DecisionModelRow): DecisionModelRecord {
  return { ...row, is_default: row.is_default === 1 };
}

/** New rows claim the default slot only when the tenant has none. */
function claimsDefault(tenantId: string) {
  return sql<number>`NOT EXISTS (SELECT 1 FROM decision_model WHERE tenant_id = ${tenantId} AND is_default = 1)`;
}

export class SqliteDecisionModelStore implements IDecisionModelStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async listDecisionModels(
    input: ListDecisionModelsInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord[]> {
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('decision_model')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .orderBy('name')
      .execute();
    return rows.map(toRecord);
  }

  async getDecisionModel(
    input: GetDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('decision_model')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  /** SQLite has no row-level FOR UPDATE; the write transaction (BEGIN IMMEDIATE) serializes writers. */
  async getDecisionModelForUpdate(
    input: GetDecisionModelInput,
    transaction: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    return await this.getDecisionModel(input, transaction);
  }

  async getDefaultDecisionModel(
    input: ListDecisionModelsInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('decision_model')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('is_default', '=', 1)
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async createDecisionModel(
    input: CreateDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord> {
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
    try {
      const row = await db
        .insertInto('decision_model')
        .values({
          tenant_id: input.tenant_id,
          name: input.name,
          is_default: claimsDefault(input.tenant_id),
          manifest: jsonbBind(input.manifest),
          created_at: timestamp,
          updated_at: timestamp,
        })
        .returning(recordColumns)
        .executeTakeFirstOrThrow();
      return toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DecisionModelNameConflictError({ tenant_id: input.tenant_id, name: input.name }, { cause: error });
      }
      throw error;
    }
  }

  async upsertDecisionModel(
    input: UpsertDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord> {
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
    const row = await db
      .insertInto('decision_model')
      .values({
        tenant_id: input.tenant_id,
        name: input.name,
        is_default: claimsDefault(input.tenant_id),
        manifest: jsonbBind(input.manifest),
        created_at: timestamp,
        updated_at: timestamp,
      })
      .onConflict(oc =>
        oc.columns(['tenant_id', 'name']).doUpdateSet({
          manifest: jsonbBind(input.manifest),
          updated_at: timestamp,
        }),
      )
      .returning(recordColumns)
      .executeTakeFirstOrThrow();
    return toRecord(row);
  }

  async setDefaultDecisionModel(
    input: SetDefaultDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const write = async (db: Transaction<Database>) => {
      const target = await this.getDecisionModel(input, db);
      if (target === undefined) {
        return undefined;
      }
      await db
        .updateTable('decision_model')
        .set({ is_default: 0 })
        .where('tenant_id', '=', input.tenant_id)
        .where('is_default', '=', 1)
        .where('name', '!=', input.name)
        .execute();
      await db
        .updateTable('decision_model')
        .set({ is_default: 1 })
        .where('tenant_id', '=', input.tenant_id)
        .where('name', '=', input.name)
        .execute();
      return await this.getDecisionModel(input, db);
    };
    return transaction ? await write(transaction) : await this.#db.transaction().execute(write);
  }

  async clearDefaultDecisionModel(
    input: SetDefaultDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const write = async (db: Transaction<Database>) => {
      const target = await this.getDecisionModel(input, db);
      if (target === undefined) {
        return undefined;
      }
      // `updated_at` tracks edits to the manifest, which a flag change is not.
      await db
        .updateTable('decision_model')
        .set({ is_default: 0 })
        .where('tenant_id', '=', input.tenant_id)
        .where('name', '=', input.name)
        .execute();
      return await this.getDecisionModel(input, db);
    };
    return transaction ? await write(transaction) : await this.#db.transaction().execute(write);
  }

  async deleteDecisionModel(input: DeleteDecisionModelInput, transaction?: Transaction<Database>): Promise<boolean> {
    const db = transaction ?? this.#db;
    const result = await db
      .deleteFrom('decision_model')
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  }
}
