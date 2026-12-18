import type { DecisionModel } from '@truefoundry/trueforge-core/core';
import { parseModelFqn } from '@truefoundry/trueforge-core/core';
import { enabledTenantModelRouting, globalModelLoggingEnabled, trueFoundryModelRouting } from '../config';
import { withTurnTags, type TurnMetadata } from '../db/turnMetadata';
import { buildDecisionModel, type ResolveModelRouting } from '../runtime/modelRouting';
import { withGlobalModelLogging } from './gatewayMetadata';
import { mapEnabledModels, resolveDefaultGatewayUrl } from './mapEnabledModels';
import type { TrueFoundryServiceFoundryServerClient } from './TrueFoundryServiceFoundryServerClient';

/**
 * Tags a classifier call the same way as every other model call of the turn (`withTurnTags`). The model
 * is shared across tenants, and neither adds names or caller metadata. `logBodies` false tells the
 * gateway not to store the bodies.
 */
export function withDecisionCallMetadata(input: {
  decisionModel: DecisionModel;
  turnMetadata: TurnMetadata;
  logBodies: boolean;
}): DecisionModel {
  const { decisionModel, turnMetadata, logBodies } = input;
  return {
    properties: decisionModel.properties,
    client: {
      create: (body, options) => {
        const callMetadata = options?.metadata;
        if (callMetadata === undefined) {
          throw new Error('Unreachable: classifier call without metadata');
        }
        const metadata = withTurnTags(callMetadata, turnMetadata);
        const headers = withGlobalModelLogging({ headers: options?.headers, logBodies });
        return decisionModel.client.create(body, { ...options, metadata, headers });
      },
    },
  };
}

/**
 * Routes with the shared platform decision model, for tenants the `TRUEFOUNDRY_MODEL_ROUTING` env enables.
 * Loads the model once, so a bad key, an unknown `decision_model.name`, or a missing gateway fails startup.
 */
export async function createTrueFoundryModelRouting({
  client,
}: {
  client:
    Pick<TrueFoundryServiceFoundryServerClient, 'listProviderIntegrations' | 'listGatewayInstallations'> | undefined;
}): Promise<ResolveModelRouting> {
  const routing = trueFoundryModelRouting();
  if (client === undefined || routing === undefined) {
    return () => Promise.resolve({ status: 'unavailable', reason: 'not_enabled' });
  }
  const { name, api_key: apiKey, base_url: baseUrlOverride } = routing.decision_model;
  const parsed = parseModelFqn(name);
  if (parsed === undefined) {
    throw new Error(`Model routing decision_model.name must be "account/model": ${name}`);
  }
  let baseUrl: string;
  let contextLength: number | undefined;
  if (baseUrlOverride !== undefined) {
    baseUrl = baseUrlOverride;
    contextLength = undefined;
  } else {
    let integrations: unknown[];
    let installations: unknown;
    try {
      [integrations, installations] = await Promise.all([
        client.listProviderIntegrations({
          accessToken: apiKey,
          filter: { provider_account_name: parsed.providerName, name: parsed.modelName },
        }),
        client.listGatewayInstallations(apiKey),
      ]);
    } catch (error) {
      throw new Error(`Model routing could not load decision model "${name}" from the ServiceFoundry server`, {
        cause: error,
      });
    }
    const model = mapEnabledModels({ integrations, modelTypes: ['decision'] }).find(
      candidate => candidate.accountName === parsed.providerName && candidate.modelName === parsed.modelName,
    );
    if (model === undefined) {
      throw new Error(`Model routing decision model "${name}" is not available to its api_key`);
    }
    try {
      baseUrl = resolveDefaultGatewayUrl(installations);
    } catch (error) {
      throw new Error('Model routing could not resolve the default TrueFoundry AI gateway', { cause: error });
    }
    contextLength = model.properties.context_length;
  }
  const decisionModel = buildDecisionModel({
    provider: { type: 'truefoundry', name: parsed.providerName },
    model: { id: `${parsed.providerName}/${parsed.modelName}`, name: parsed.modelName },
    name,
    baseUrl,
    apiKey,
    contextLength,
  });
  return tenantId => {
    if (enabledTenantModelRouting(routing, tenantId) === undefined) {
      return Promise.resolve({ status: 'unavailable', reason: 'not_enabled' });
    }
    return Promise.resolve({
      status: 'available',
      routing: {
        question: { conversation: routing.conversation, task: routing.task },
        moveDownConfidence: routing.move_down_confidence,
        decisionModelForTurn: turnMetadata =>
          withDecisionCallMetadata({ decisionModel, turnMetadata, logBodies: globalModelLoggingEnabled() }),
      },
    });
  };
}
