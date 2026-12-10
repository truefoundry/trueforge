import {
  DEFAULT_MOVE_DOWN_CONFIDENCE,
  DEFAULT_ROUTING_QUESTION,
  type DecisionModel,
} from '@truefoundry/trueforge-core/core';
import type { ResolveModelRouting } from '../../src/runtime/modelRouting';
import { createTrueFoundryModelRouting } from '../../src/truefoundry/decisionModel';

const unusedDecisionModel: DecisionModel = {
  client: { create: () => Promise.reject(new Error('Decision model is not called in this test')) },
  properties: { contextLength: undefined },
};

/** Routing that never runs. */
export const noModelRouting: ResolveModelRouting = () =>
  Promise.resolve({ status: 'unavailable', reason: 'not_enabled' });

/** Routing that is available for every tenant. */
export const availableModelRouting: ResolveModelRouting = () =>
  Promise.resolve({
    status: 'available',
    routing: {
      question: DEFAULT_ROUTING_QUESTION,
      moveDownConfidence: DEFAULT_MOVE_DOWN_CONFIDENCE,
      decisionModelForTurn: () => unusedDecisionModel,
    },
  });

/** Serves the decision model `typesafe/jev-1.13.0` that the tests' `TRUEFOUNDRY_MODEL_ROUTING` names. */
const platformClient = {
  listProviderIntegrations: () =>
    Promise.resolve([
      {
        name: 'jev-1.13.0',
        manifest: { model_types: ['decision'] },
        providerAccount: { name: 'typesafe' },
        metadata: { limits: { context_window: 32000 } },
      },
    ]),
  listGatewayInstallations: () => Promise.resolve([{ isDefault: true, manifest: { url: 'https://gateway.example' } }]),
};

/** Platform routing: follows `TRUEFOUNDRY_MODEL_ROUTING` in the global configuration, which tests set. */
export const platformModelRouting: ResolveModelRouting = async tenantId =>
  (await createTrueFoundryModelRouting({ client: platformClient }))(tenantId);
