import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import {
  DecisionModelDefaultConflictError,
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
import { DECISION_MODEL_TENANT_DEFAULT_UQ } from '../../indexes';
import { isPgConstraint, isUniqueViolation } from '../client';
import { json, now } from '../sqlExpressions';
import type { Database, DecisionModelTable } from '../types';

function toRecord(row: Selectable<DecisionModelTable>): DecisionModelRecord {
  return {
    tenant_id: row.tenant_id,
    name: row.name,
    is_default: row.is_default,
    manifest: row.manifest,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

/** New rows claim the default slot only when the tenant has none. */
function claimsDefault(tenantId: string) {
  return sql<boolean>`NOT EXISTS (SELECT 1 FROM decision_model WHERE tenant_id = ${tenantId} AND is_default)`;
}

function isDefaultViolation(error: unknown): boolean {
  return isUniqueViolation(error) && isPgConstraint(error, DECISION_MODEL_TENANT_DEFAULT_UQ);
}

export class PostgresDecisionModelStore implements IDecisionModelStore<Transaction<Database>> {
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
      .selectAll()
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
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .executeTakeFirst();
    return row ? toRecord(row) : undefined;
  }

  async getDecisionModelForUpdate(
    input: GetDecisionModelInput,
    transaction: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const row = await transaction
      .selectFrom('decision_model')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .forUpdate()
      .executeTakeFirst();
    return row ? toRecord(row) : undefined;
  }

  async getDefaultDecisionModel(
    input: ListDecisionModelsInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('decision_model')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('is_default', '=', true)
      .executeTakeFirst();
    return row ? toRecord(row) : undefined;
  }

  async createDecisionModel(
    input: CreateDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord> {
    const db = transaction ?? this.#db;
    try {
      const row = await db
        .insertInto('decision_model')
        .values({
          tenant_id: input.tenant_id,
          name: input.name,
          is_default: claimsDefault(input.tenant_id),
          manifest: json(input.manifest),
          created_at: now(),
          updated_at: now(),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return toRecord(row);
    } catch (error) {
      if (isDefaultViolation(error)) {
        throw new DecisionModelDefaultConflictError({ tenant_id: input.tenant_id }, { cause: error });
      }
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
    try {
      const row = await db
        .insertInto('decision_model')
        .values({
          tenant_id: input.tenant_id,
          name: input.name,
          is_default: claimsDefault(input.tenant_id),
          manifest: json(input.manifest),
          created_at: now(),
          updated_at: now(),
        })
        .onConflict(oc =>
          oc.columns(['tenant_id', 'name']).doUpdateSet({
            manifest: json(input.manifest),
            updated_at: now(),
          }),
        )
        .returningAll()
        .executeTakeFirstOrThrow();
      return toRecord(row);
    } catch (error) {
      if (isDefaultViolation(error)) {
        throw new DecisionModelDefaultConflictError({ tenant_id: input.tenant_id }, { cause: error });
      }
      throw error;
    }
  }

  async setDefaultDecisionModel(
    input: SetDefaultDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const write = async (db: Transaction<Database>) => {
      // Lock the target first so concurrent callers queue rather than race the partial index.
      const target = await this.getDecisionModelForUpdate(input, db);
      if (target === undefined) {
        return undefined;
      }
      try {
        await db
          .updateTable('decision_model')
          .set({ is_default: false })
          .where('tenant_id', '=', input.tenant_id)
          .where('is_default', '=', true)
          .where('name', '!=', input.name)
          .execute();
        await db
          .updateTable('decision_model')
          .set({ is_default: true })
          .where('tenant_id', '=', input.tenant_id)
          .where('name', '=', input.name)
          .execute();
      } catch (error) {
        if (isDefaultViolation(error)) {
          throw new DecisionModelDefaultConflictError({ tenant_id: input.tenant_id }, { cause: error });
        }
        throw error;
      }
      return await this.getDecisionModel(input, db);
    };
    return transaction ? await write(transaction) : await this.#db.transaction().execute(write);
  }

  async clearDefaultDecisionModel(
    input: SetDefaultDecisionModelInput,
    transaction?: Transaction<Database>,
  ): Promise<DecisionModelRecord | undefined> {
    const write = async (db: Transaction<Database>) => {
      const target = await this.getDecisionModelForUpdate(input, db);
      if (target === undefined) {
        return undefined;
      }
      // `updated_at` tracks edits to the manifest, which a flag change is not.
      await db
        .updateTable('decision_model')
        .set({ is_default: false })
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
