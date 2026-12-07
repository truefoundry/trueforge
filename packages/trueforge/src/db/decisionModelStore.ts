import type { DecisionModelManifest } from '../schemas/decisionModel';

export interface DecisionModelRecord {
  tenant_id: string;
  manifest: DecisionModelManifest;
  created_at: string;
  updated_at: string;
}

export interface UpsertDecisionModelInput {
  tenant_id: string;
  manifest: DecisionModelManifest;
}

export interface IDecisionModelStore<TTransaction = never> {
  getDecisionModel(tenantId: string, transaction?: TTransaction): Promise<DecisionModelRecord | undefined>;
  /** Single-row write: creates the decision model or replaces the whole manifest. */
  upsertDecisionModel(input: UpsertDecisionModelInput, transaction?: TTransaction): Promise<DecisionModelRecord>;
}
