import {
  DEFAULT_MOVE_DOWN_CONFIDENCE,
  DEFAULT_ROUTING_QUESTION,
  OpenAIDecisionModel,
  type DecisionModel,
  type RoutingQuestion,
} from '@truefoundry/trueforge-core/core';
import type { IDecisionModelStore } from '../db/decisionModelStore';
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

/** Whether Auto can route for a tenant, and with what. Resolved per call so settings changes apply immediately. */
export type ResolveModelRouting = (tenantId: string) => Promise<ModelRoutingResolution>;

/** Routes with the tenant's default decision model. */
export function createStoredDecisionModelRouting({
  decisionModelStore,
}: {
  decisionModelStore: IDecisionModelStore;
}): ResolveModelRouting {
  return async tenantId => {
    const record = await decisionModelStore.getDefaultDecisionModel({ tenant_id: tenantId });
    if (record === undefined) {
      return { status: 'unavailable', reason: 'no_decision_model' };
    }
    const { model_id, base_url, auth } = record.manifest;
    // `custom` endpoints must be OpenAI-compatible, so both types share the OpenAI client.
    const decisionModel: DecisionModel = {
      client: new OpenAIDecisionModel({
        provider: { type: 'openai', name: 'openai' },
        model: { id: model_id, name: model_id },
        name: model_id,
        baseUrl: base_url,
        apiKey: auth.api_key,
        headers: {},
      }),
      properties: { contextLength: undefined },
    };
    return {
      status: 'available',
      routing: {
        question: DEFAULT_ROUTING_QUESTION,
        moveDownConfidence: DEFAULT_MOVE_DOWN_CONFIDENCE,
        decisionModelForTurn: () => decisionModel,
      },
    };
  };
}
