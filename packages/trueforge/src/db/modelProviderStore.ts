/**
 * Configured model providers: identity columns plus the Zod-validated
 * `ModelProviderManifest` document. Implementations: Postgres, Sqlite, and
 * TrueFoundry (read-only ServiceFoundry server listing).
 */
import type { ResourceName } from '../schemas/common';
import type { AvailableModel, ModelProperties, ModelProviderManifest } from '../schemas/modelProvider';
import type { TurnMetadata } from './turnMetadata';

export interface ModelProviderRecord {
  tenant_id: string;
  name: ResourceName;
  manifest: ModelProviderManifest;
  /** TrueFoundry only: selected model names the gateway no longer offers. */
  unavailable_models?: string[];
  /** TrueFoundry only: the token this request invokes the gateway with. Never stored or returned by the API. */
  gateway_token?: string;
  /** ISO-8601 UTC instant. */
  created_at: string;
  /** ISO-8601 UTC instant. */
  updated_at: string;
}

export interface ListModelProvidersInput {
  tenant_id: string;
}

/** Store model. `cost` is undefined without integration metadata. */
export interface ModelInfo extends Omit<AvailableModel, 'properties'> {
  /** Configured properties only; `auto_routing` is computed per request. */
  properties: ModelProperties;
  /** Blended USD per million tokens: 0.75 × input + 0.25 × output. */
  cost: number | undefined;
}

export interface GetModelProviderInput {
  tenant_id: string;
  name: string;
  model_name: string;
}

export interface GetModelProviderForUpdateInput {
  tenant_id: string;
  name: string;
}

export interface CreateModelProviderInput {
  tenant_id: string;
  /** Derived from the document by `modelProviderName`, never chosen by the caller. */
  name: ResourceName;
  manifest: ModelProviderManifest;
}

/** Same shape as create for now; kept as a distinct name for the upsert path. */
export type UpsertModelProviderInput = CreateModelProviderInput;

export interface DeleteModelProviderInput {
  tenant_id: string;
  name: string;
}

/** Unique `(tenant_id, name)` violation on create. */
export class ModelProviderNameConflictError extends Error {
  readonly tenant_id: string;
  readonly provider_name: string;

  constructor({ tenant_id, name }: { tenant_id: string; name: string }, options?: ErrorOptions) {
    super(`Model provider name already exists: ${name}`, options);
    this.name = 'ModelProviderNameConflictError';
    this.tenant_id = tenant_id;
    this.provider_name = name;
  }
}

export interface IModelProviderStore<TTransaction = never> {
  listProviders(input: ListModelProvidersInput, transaction?: TTransaction): Promise<ModelProviderRecord[]>;
  getProvider(input: GetModelProviderInput, transaction?: TTransaction): Promise<ModelProviderRecord | undefined>;
  /**
   * Load one provider while holding a row lock for the lifetime of `transaction`.
   * Postgres: `SELECT … FOR UPDATE`. SQLite: plain read under a write txn (BEGIN IMMEDIATE).
   * Required before read-modify-write of secrets so concurrent keep/rotate cannot interleave.
   */
  getProviderForUpdate(
    input: GetModelProviderForUpdateInput,
    transaction: TTransaction,
  ): Promise<ModelProviderRecord | undefined>;
  /** Inserts a new provider. Throws ModelProviderNameConflictError on name clash. */
  createProvider(input: CreateModelProviderInput, transaction?: TTransaction): Promise<ModelProviderRecord>;
  /** Single-row write: creates the provider or replaces the whole manifest (models included). */
  upsertProvider(input: UpsertModelProviderInput, transaction?: TTransaction): Promise<ModelProviderRecord>;
  /** Removes one provider and every model it declares. Resolves `false` when no row matched. */
  deleteProvider(input: DeleteModelProviderInput, transaction?: TTransaction): Promise<boolean>;
  /** Flattens manifests into the FQN read view. Integration metadata overrides canonical_model and cost when the store has it. */
  listModels(input: ListModelProvidersInput, transaction?: TTransaction): Promise<ModelInfo[]>;
  /** Extra headers for a model invoke. */
  resolveInvokeHeaders(input: {
    record: ModelProviderRecord;
    turnMetadata?: TurnMetadata;
  }): Promise<Record<string, string>>;
}

export function modelPropertiesWarning(input: { properties: ModelProperties }): string | undefined {
  const missing: string[] = [];
  if (input.properties.reasoning_efforts === undefined || input.properties.reasoning_efforts.length === 0) {
    missing.push('reasoning effort');
  }
  if (input.properties.context_length === undefined) {
    missing.push('context length');
  }
  if (missing.length === 0) {
    return undefined;
  }
  const missingText = missing.join(' and ');
  return `${missingText.charAt(0).toUpperCase()}${missingText.slice(1)} ${missing.length > 1 ? 'are' : 'is'} not configured for this model, which may affect TrueForge's performance.`;
}

/** Application-side flatten shared by both store implementations. */
export function flattenProviderModels(records: ModelProviderRecord[]): ModelInfo[] {
  return records.flatMap(record =>
    record.manifest.models.map(model => {
      const warning = modelPropertiesWarning({ properties: model.properties });
      return {
        name: `${record.name}/${model.name}`,
        model_id: model.model_id,
        provider: { name: record.name },
        properties: model.properties,
        ...(model.canonical_model === undefined ? {} : { canonical_model: model.canonical_model }),
        ...(warning === undefined ? {} : { warning }),
        cost: undefined,
      };
    }),
  );
}
