import { SUPPORTED_REASONING_EFFORTS } from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import configuration, { isTrueFoundryModeEnabled } from '../config';
import type { ModelProperties, ReasoningEffort } from '../schemas/modelProvider';

const ModelParamSchema = z.object({
  key: z.string(),
  supportedValues: z.array(z.string()).optional(),
});

const RegionCostSchema = z.object({
  region: z.string().nullish(),
  input_cost_per_token: z.number(),
  output_cost_per_token: z.number(),
});

// Routing-only fields fall back to undefined on an unexpected shape, so they can never break listing.
const MetadataSchema = z.object({
  limits: z
    .object({
      context_window: z.number().optional(),
      max_input_tokens: z.number().optional(),
      max_output_tokens: z.number().optional(),
      max_tokens: z.number().optional(),
    })
    .optional(),
  params: z.array(ModelParamSchema).optional(),
  canonical_model: z.string().min(1).nullish().catch(undefined),
  costs: z.array(RegionCostSchema.nullable().catch(null)).optional().catch(undefined),
});

const IntegrationSchema = z.object({
  name: z.string().min(1),
  manifest: z.object({ model_types: z.array(z.string()).optional() }),
  providerAccount: z.object({ name: z.string().min(1) }),
  metadata: MetadataSchema.optional(),
});

type IntegrationMetadata = z.infer<typeof MetadataSchema>;

function toReasoningEfforts(params: IntegrationMetadata['params']): ReasoningEffort[] | undefined {
  if (!params) {
    return undefined;
  }
  const matched: ReasoningEffort[] = [];
  for (const param of params) {
    if (param.key !== 'reasoning_effort') {
      continue;
    }
    for (const value of param.supportedValues ?? []) {
      const effort = SUPPORTED_REASONING_EFFORTS.find(item => item === value);
      if (effort && !matched.includes(effort)) {
        matched.push(effort);
      }
    }
  }
  return matched.length > 0 ? matched : undefined;
}

function toProperties(metadata: IntegrationMetadata | undefined): ModelProperties {
  const limits = metadata?.limits;
  const contextLength = limits?.context_window ?? limits?.max_input_tokens;
  const maxOutputTokens = limits?.max_output_tokens ?? limits?.max_tokens;
  const reasoningEfforts = toReasoningEfforts(metadata?.params);
  return {
    ...(contextLength ? { context_length: contextLength } : {}),
    ...(maxOutputTokens ? { max_output_tokens: maxOutputTokens } : {}),
    ...(reasoningEfforts ? { reasoning_efforts: reasoningEfforts } : {}),
  };
}

/** Blended USD per million tokens from the default (`*` region) cost, weighted 3:1 input to output. */
function toBlendedCost(metadata: IntegrationMetadata | undefined): number | undefined {
  const cost = metadata?.costs?.find(entry => entry?.region === '*');
  return cost === undefined || cost === null
    ? undefined
    : (0.75 * cost.input_cost_per_token + 0.25 * cost.output_cost_per_token) * 1e6;
}

function integrationModelInfo(metadata: IntegrationMetadata | undefined): {
  canonical_model?: string;
  cost: number | undefined;
} {
  const canonicalModel = metadata?.canonical_model;
  return {
    ...(canonicalModel ? { canonical_model: canonicalModel } : {}),
    cost: toBlendedCost(metadata),
  };
}

export interface TrueFoundryEnabledModel {
  accountName: string;
  modelName: string;
  properties: ModelProperties;
  /** Provider-neutral model id from the integration metadata. */
  canonical_model?: string;
  /** Blended USD per million tokens from the integration's default-region cost. */
  cost: number | undefined;
}

/** `modelTypes` defaults to chat only, so listings never show models agents can't run on. */
export function mapEnabledModels(input: {
  integrations: readonly unknown[];
  modelTypes?: readonly string[];
}): TrueFoundryEnabledModel[] {
  const modelTypes = input.modelTypes ?? ['chat'];
  const models: TrueFoundryEnabledModel[] = [];
  for (const row of input.integrations) {
    const integration = IntegrationSchema.parse(row);
    if (!integration.manifest.model_types?.some(type => modelTypes.includes(type))) {
      continue;
    }
    models.push({
      accountName: integration.providerAccount.name,
      modelName: integration.name,
      properties: toProperties(integration.metadata),
      ...integrationModelInfo(integration.metadata),
    });
  }
  return models;
}

/**
 * Applies `TRUEFOUNDRY_TENANT_ID_TO_ALLOWED_MODEL_PROVIDER_ACCOUNTS` when TrueFoundry mode is on.
 * Tenants omitted from the map are unfiltered; listed tenants keep only matching `accountName`s.
 */
export function filterEnvModels(input: {
  tenant_id: string;
  models: readonly TrueFoundryEnabledModel[];
}): TrueFoundryEnabledModel[] {
  if (!isTrueFoundryModeEnabled(configuration)) {
    return [...input.models];
  }
  const allowedAccounts = configuration.TRUEFOUNDRY_TENANT_ID_TO_ALLOWED_MODEL_PROVIDER_ACCOUNTS[input.tenant_id];
  if (allowedAccounts === undefined) {
    return [...input.models];
  }
  const allowed = new Set(allowedAccounts);
  return input.models.filter(model => allowed.has(model.accountName));
}

const InstallationSchema = z.object({
  isDefault: z.boolean().optional(),
  manifest: z.object({ url: z.string().min(1) }),
});

const InstallationsEnvelopeSchema = z.union([z.array(z.unknown()), z.object({ data: z.array(z.unknown()) })]);

export function resolveDefaultGatewayUrl(payload: unknown): string {
  const envelope = InstallationsEnvelopeSchema.parse(payload);
  const rows = Array.isArray(envelope) ? envelope : envelope.data;
  for (const row of rows) {
    const installation = InstallationSchema.parse(row);
    if (installation.isDefault === true) {
      return installation.manifest.url;
    }
  }
  throw new HTTPException(502, { message: 'No default TrueFoundry AI gateway installation is configured' });
}
