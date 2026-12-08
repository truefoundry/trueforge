import type { AgentMetadata, DecisionModel } from '@truefoundry/trueforge-core/core';
import { OpenAIDecisionModel, parseModelFqn } from '@truefoundry/trueforge-core/core';
import configuration, { isTrueFoundryModeEnabled, trueFoundryModelRouting } from '../config';
import type { TurnMetadata } from '../db/turnMetadata';
import { TFG_METADATA_PREFIX, withGlobalModelLogging } from './gatewayMetadata';
import { mapEnabledModels, resolveDefaultGatewayUrl } from './mapEnabledModels';
import type { TrueFoundryServiceFoundryServerClient } from './TrueFoundryServiceFoundryServerClient';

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
  return {
    properties: decisionModel.properties,
    client: {
      create: (body, options) => {
        const callMetadata = options?.metadata;
        if (callMetadata === undefined) {
          throw new Error('Unreachable: classifier call without metadata');
        }
        const modelType = callMetadata['tfg.model_type'];
        const agentId = turnMetadata.agent?.id;
        const metadata: AgentMetadata = {
          'tfg.thread_id': callMetadata['tfg.thread_id'],
          'tfg.usage_reason': callMetadata['tfg.usage_reason'],
          ...(modelType === undefined ? {} : { 'tfg.model_type': modelType }),
          [sessionKey]: turnMetadata.sessionId,
          [turnKey]: turnMetadata.turnId,
          ...(agentId === undefined ? {} : { [agentKey]: agentId }),
        };
        const headers = withGlobalModelLogging({ headers: options?.headers, logBodies });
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
  const client = input.client;
  const routing = trueFoundryModelRouting();
  if (routing === undefined) {
    return undefined;
  }
  const { name, api_key: apiKey, base_url: baseUrlOverride } = routing.decision_model;
  const parsed = parseModelFqn(name);
  if (parsed === undefined) {
    throw new Error(`Model routing decision_model.name must be "account/model": ${name}`);
  }
  if (baseUrlOverride !== undefined) {
    return buildDecisionModel({
      name,
      apiKey,
      baseUrl: baseUrlOverride,
      accountName: parsed.providerName,
      modelName: parsed.modelName,
      contextLength: undefined,
    });
  }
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
  let baseUrl: string;
  try {
    baseUrl = resolveDefaultGatewayUrl(installations);
  } catch (error) {
    throw new Error('Model routing could not resolve the default TrueFoundry AI gateway', { cause: error });
  }
  return buildDecisionModel({
    name,
    apiKey,
    baseUrl,
    accountName: model.accountName,
    modelName: model.modelName,
    contextLength: model.properties.context_length,
  });
}

function buildDecisionModel(input: {
  name: string;
  apiKey: string;
  baseUrl: string;
  accountName: string;
  modelName: string;
  contextLength: number | undefined;
}): DecisionModel {
  return {
    client: new OpenAIDecisionModel({
      provider: { type: 'truefoundry', name: input.accountName },
      model: { id: `${input.accountName}/${input.modelName}`, name: input.modelName },
      name: input.name,
      baseUrl: input.baseUrl,
      apiKey: input.apiKey,
      headers: {},
    }),
    properties: { contextLength: input.contextLength },
  };
}
