import type { ResourceName } from '../schemas/common';
import type { DecisionModelManifest } from '../schemas/decisionModel';

export interface DecisionModelRecord {
  tenant_id: string;
  name: ResourceName;
  /** The decision model Auto routes with; at most one per tenant. */
  is_default: boolean;
  manifest: DecisionModelManifest;
  /** ISO-8601 UTC instant. */
  created_at: string;
  /** ISO-8601 UTC instant. */
  updated_at: string;
}

export interface ListDecisionModelsInput {
  tenant_id: string;
}

export interface GetDecisionModelInput {
  tenant_id: string;
  name: string;
}

export interface CreateDecisionModelInput {
  tenant_id: string;
  /** Equals `manifest.name`; the row's key column. */
  name: ResourceName;
  manifest: DecisionModelManifest;
}

export type UpsertDecisionModelInput = CreateDecisionModelInput;

export type DeleteDecisionModelInput = GetDecisionModelInput;

export type SetDefaultDecisionModelInput = GetDecisionModelInput;

/** Unique `(tenant_id, name)` violation on create. */
export class DecisionModelNameConflictError extends Error {
  readonly tenant_id: string;
  readonly decision_model_name: string;

  constructor({ tenant_id, name }: { tenant_id: string; name: string }, options?: ErrorOptions) {
    super(`Decision model name already exists: ${name}`, options);
    this.name = 'DecisionModelNameConflictError';
    this.tenant_id = tenant_id;
    this.decision_model_name = name;
  }
}

/** Raised when the tenant's default moved concurrently. */
export class DecisionModelDefaultConflictError extends Error {
  readonly tenant_id: string;

  constructor({ tenant_id }: { tenant_id: string }, options?: ErrorOptions) {
    super(`Decision model default changed concurrently for tenant ${tenant_id}`, options);
    this.name = 'DecisionModelDefaultConflictError';
    this.tenant_id = tenant_id;
  }
}

export interface IDecisionModelStore<TTransaction = never> {
  listDecisionModels(input: ListDecisionModelsInput, transaction?: TTransaction): Promise<DecisionModelRecord[]>;
  getDecisionModel(input: GetDecisionModelInput, transaction?: TTransaction): Promise<DecisionModelRecord | undefined>;
  /**
   * Load one decision model while holding a lock for the lifetime of `transaction`.
   * Postgres: `SELECT … FOR UPDATE`. SQLite: plain read under a write txn (BEGIN IMMEDIATE).
   * Required before read-modify-write of the secret so concurrent keep/rotate cannot interleave.
   */
  getDecisionModelForUpdate(
    input: GetDecisionModelInput,
    transaction: TTransaction,
  ): Promise<DecisionModelRecord | undefined>;
  /** The tenant's default by `is_default`, not by name. Undefined when none holds the flag. */
  getDefaultDecisionModel(
    input: ListDecisionModelsInput,
    transaction?: TTransaction,
  ): Promise<DecisionModelRecord | undefined>;
  /**
   * Throws `DecisionModelNameConflictError` when the name is taken. The row becomes the tenant's
   * default when the tenant has none.
   */
  createDecisionModel(input: CreateDecisionModelInput, transaction?: TTransaction): Promise<DecisionModelRecord>;
  /**
   * Creates the decision model or replaces the whole manifest. A new row becomes the tenant's
   * default when the tenant has none; replacing never moves the flag.
   */
  upsertDecisionModel(input: UpsertDecisionModelInput, transaction?: TTransaction): Promise<DecisionModelRecord>;
  /** Makes the row the tenant's only default. Undefined when it does not exist. */
  setDefaultDecisionModel(
    input: SetDefaultDecisionModelInput,
    transaction?: TTransaction,
  ): Promise<DecisionModelRecord | undefined>;
  /** Clears the flag on the row. Undefined when it does not exist. */
  clearDefaultDecisionModel(
    input: SetDefaultDecisionModelInput,
    transaction?: TTransaction,
  ): Promise<DecisionModelRecord | undefined>;
  /** Returns whether a row was removed. */
  deleteDecisionModel(input: DeleteDecisionModelInput, transaction?: TTransaction): Promise<boolean>;
}
