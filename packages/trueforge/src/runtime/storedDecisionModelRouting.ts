import { DEFAULT_MOVE_DOWN_CONFIDENCE, DEFAULT_ROUTING_QUESTION } from '@truefoundry/trueforge-core/core';
import type { IDecisionModelStore } from '../db/decisionModelStore';
import { buildDecisionModel, type ResolveModelRouting } from './modelRouting';

/** Routes with the tenant's default stored decision model. */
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
    // `custom` endpoints must be OpenAI-compatible, so both manifest types use the OpenAI provider.
    const decisionModel = buildDecisionModel({
      provider: { type: 'openai', name: 'openai' },
      model: { id: model_id, name: model_id },
      name: model_id,
      baseUrl: base_url,
      apiKey: auth.api_key,
      contextLength: undefined,
    });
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
