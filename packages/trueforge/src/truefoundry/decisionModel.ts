import type { DecisionModel } from '@truefoundry/trueforge-core/core';
import { OpenAIDecisionModel, parseModelFqn } from '@truefoundry/trueforge-core/core';
import configuration, { isTrueFoundryModeEnabled, trueFoundryModelRouting } from '../config';
import type { TurnMetadata } from '../db/turnMetadata';
import { TFG_METADATA_PREFIX, X_TFY_LOGGING_CONFIG } from './gatewayMetadata';
import { mapEnabledModels, resolveDefaultGatewayUrl } from './mapEnabledModels';
import type { TrueFoundryServiceFoundryServerClient } from './TrueFoundryServiceFoundryServerClient';

/** Body logging off for one call. Applies when no gateway logging rule matches the request. */
const LOGGING_DISABLED = '{"enabled":false}';

/**
 * Server-generated ids for one classifier call. The model is shared across tenants, so names and
 * caller metadata stay off the call. `logBodies` false tells the gateway not to store the bodies.
 */
export function withDecisionCallMetadata(input: {
  decisionModel: DecisionModel;
  turnMetadata: TurnMetadata;
  logBodies: boolean;
}): DecisionModel {
  const { decisionModel, turnMetadata, logBodies } = input;
  const sessionKey = `${TFG_METADATA_PREFIX}.session_id`;
  const turnKey = `${TFG_METADATA_PREFIX}.turn_id`;
  const agentKey = `${TFG_METADATA_PREFIX}.agent_id`;
  const threadKey = `${TFG_METADATA_PREFIX}.thread_id`;
  const usageReasonKey = `${TFG_METADATA_PREFIX}.usage_reason`;
  return {
    properties: decisionModel.properties,
    client: {
      create: (body, options) => {
        const metadata: Record<string, string> = {
          [sessionKey]: turnMetadata.sessionId,
          [turnKey]: turnMetadata.turnId,
        };
        for (const key of [threadKey, usageReasonKey]) {
          const value = options?.metadata?.[key];
          if (value !== undefined) {
            metadata[key] = value;
          }
        }
        const agentId = turnMetadata.agent?.id;
        if (agentId !== undefined) {
          metadata[agentKey] = agentId;
        }
        const headers = logBodies
          ? options?.headers
          : { ...options?.headers, [X_TFY_LOGGING_CONFIG]: LOGGING_DISABLED };
        return decisionModel.client.create(body, { ...options, metadata, headers });
      },
    },
  };
}

/**
 * Loads the shared decision model once. Undefined when routing is not configured.
 * A bad key, an unknown `decision_model.name`, or a missing gateway fails startup.
 */
export async function loadDecisionModel(input: {
  client: TrueFoundryServiceFoundryServerClient | undefined;
}): Promise<DecisionModel | undefined> {
  if (!isTrueFoundryModeEnabled(configuration) || input.client === undefined) {
    return undefined;
  }
  const routing = trueFoundryModelRouting();
  if (routing === undefined) {
    return undefined;
  }
  const { name, api_key: apiKey } = routing.decision_model;
  const parsed = parseModelFqn(name);
  if (parsed === undefined) {
    throw new Error(`Model routing decision_model.name must be "account/model": ${name}`);
  }
  let integrations: unknown[];
  let installations: unknown;
  try {
    [integrations, installations] = await Promise.all([
      input.client.listProviderIntegrations({
        accessToken: apiKey,
        filter: { provider_account_name: parsed.providerName, name: parsed.modelName },
      }),
      input.client.listGatewayInstallations(apiKey),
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
  let baseUrl: string;
  try {
    baseUrl = resolveDefaultGatewayUrl(installations);
  } catch (error) {
    throw new Error('Model routing could not resolve the default TrueFoundry AI gateway', { cause: error });
  }
  return {
    client: new OpenAIDecisionModel({
      provider: { type: 'truefoundry', name: model.accountName },
      model: { id: `${model.accountName}/${model.modelName}`, name: model.modelName },
      name,
      baseUrl,
      apiKey,
      headers: {},
    }),
    properties: { contextLength: model.properties.context_length },
  };
}
