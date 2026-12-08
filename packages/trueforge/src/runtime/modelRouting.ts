import { OpenAIDecisionModel, type DecisionModel, type RoutingQuestion } from '@truefoundry/trueforge-core/core';
import type { TurnMetadata } from '../db/turnMetadata';

export interface TenantModelRouting {
  question: RoutingQuestion;
  moveDownConfidence: number;
  /** The tenant's decision model for one turn's classifier calls. */
  decisionModelForTurn: (turnMetadata: TurnMetadata) => DecisionModel;
}

export type ModelRoutingResolution =
  | { status: 'available'; routing: TenantModelRouting }
  | { status: 'unavailable'; reason: 'not_enabled' | 'no_decision_model' };

/**
 * Whether Auto can route for a tenant, and with what. Takes the tenant because the answer is per tenant in
 * every mode (a stored decision model, or the platform's tenant allow-list), and is resolved on each call so
 * settings changes apply immediately.
 */
export type ResolveModelRouting = (tenantId: string) => Promise<ModelRoutingResolution>;

/** A decision model over an OpenAI Decisions API endpoint; the modes differ only in who owns the endpoint and key. */
export function buildDecisionModel({
  provider,
  model,
  name,
  baseUrl,
  apiKey,
  contextLength,
}: {
  provider: { type: 'openai' | 'truefoundry'; name: string };
  model: { id: string; name: string };
  name: string;
  baseUrl: string;
  apiKey: string;
  contextLength: number | undefined;
}): DecisionModel {
  return {
    client: new OpenAIDecisionModel({ provider, model, name, baseUrl, apiKey, headers: {} }),
    properties: { contextLength },
  };
}
