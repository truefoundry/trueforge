/**
 * Model-provider domain + wire schemas: configured provider manifests (DB jsonb)
 * and OpenAPI request/response shapes. Catalog file schemas live on ModelCatalog.
 */
import { z } from '@hono/zod-openapi';
import {
  ROOT_ROUTING_CATEGORIES,
  SUPPORTED_REASONING_EFFORTS,
  VERCEL_AI_PROVIDER_NAMES,
} from '@truefoundry/trueforge-core/core';
import { NameSchema, uniqueNames, type ResourceName } from './common';

/** Every type the harness has an adapter for; a test asserts each one has a schema below. */
export const ModelProviderTypeSchema = z.enum(VERCEL_AI_PROVIDER_NAMES).openapi('ModelProviderType');

type ModelProviderType = z.infer<typeof ModelProviderTypeSchema>;

export const ReasoningEffortSchema = z.enum(SUPPORTED_REASONING_EFFORTS).openapi('ReasoningEffort');

export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

// Where a type has two versions, `Input` is what a client sends and `Output` is what the API returns, which includes
// what only the server knows (such as `auto_routing`, `warning` and `unavailable`).
const modelPropertyFields = {
  context_length: z.number().int().positive().optional().describe('Maximum context window size in tokens.'),
  max_output_tokens: z.number().int().positive().optional().describe('Maximum output tokens the model can generate.'),
  reasoning_efforts: z
    .array(ReasoningEffortSchema)
    .min(1)
    .optional()
    .describe('Supported reasoning-effort values for this model.'),
};

/** What a client may set, with no server-set fields. Used by the shipped catalog file. */
export const PresetModelPropertiesSchema = z.object(modelPropertyFields).strict();

export const ModelPropertiesInputSchema = z
  .object({
    ...modelPropertyFields,
    // Declared so a model read from the API can be sent back unchanged; undeclared fields are rejected.
    auto_routing: z.unknown().optional().describe('Set by the server; ignored on writes.'),
  })
  .strict()
  .describe('Optional model capability metadata.')
  .openapi('ModelPropertiesInput');

export const AutoRoutingCategorySchema = z
  .enum(ROOT_ROUTING_CATEGORIES)
  .describe('A routing category a model can serve.')
  .openapi('AutoRoutingCategory');

const supportedAutoRoutingFields = {
  supported: z.literal(true).describe('The model supports Auto routing.'),
  categories: z.array(AutoRoutingCategorySchema).min(1).describe('Categories the model can serve.'),
};

const UnsupportedAutoRoutingSchema = z
  .object({
    supported: z.literal(false).describe('The model does not support Auto routing.'),
    unsupported_reason: z.string().min(1).describe('Why the model does not support Auto routing.'),
  })
  .strict();

export const AutoRoutingSchema = z
  .discriminatedUnion('supported', [
    z
      .object({
        ...supportedAutoRoutingFields,
        enabled: z.boolean().describe("Whether the model is in the tenant's Auto candidate list."),
      })
      .strict(),
    UnsupportedAutoRoutingSchema,
  ])
  .describe('Whether the model supports Auto routing and, if so, how.')
  .openapi('AutoRouting');

/** A catalog model is not configured yet, so there is no `enabled` to report. */
export const CatalogAutoRoutingSchema = z
  .discriminatedUnion('supported', [z.object(supportedAutoRoutingFields).strict(), UnsupportedAutoRoutingSchema])
  .describe('Whether the model supports Auto routing and, if so, for which categories.')
  .openapi('CatalogAutoRouting');

export const CatalogModelPropertiesSchema = z
  .object({ ...modelPropertyFields, auto_routing: CatalogAutoRoutingSchema })
  .strict()
  .describe('Model capability metadata and Auto routing support.')
  .openapi('CatalogModelProperties');

/** The configured properties plus the computed, read-only `auto_routing`. */
export const ModelPropertiesOutputSchema = z
  .object({ ...modelPropertyFields, auto_routing: AutoRoutingSchema })
  .strict()
  .describe('Model capability metadata and Auto routing support.')
  .openapi('ModelPropertiesOutput');

/**
 * One half of a fully qualified `provider/model` name. Names are spelled as the gateway spells them (dots and
 * underscores included), so they skip the local resource-name rule. Only `/` is reserved, since it separates the halves.
 */
export const TrueFoundryGatewayNameSchema = z
  .string()
  .min(1)
  .regex(/^[^/\s]+$/, 'must not contain "/" or whitespace')
  .describe('One half of a `provider/model` name. This is the name accepted by the TrueFoundry gateway.')
  .openapi('TrueFoundryGatewayName');

const modelIdentityFields = {
  model_id: z.string().min(1).describe('Upstream, provider-specific identifier sent to the provider API.'),
  canonical_model: z.string().min(1).optional().describe('Provider-neutral model id, e.g. "openai/gpt-5-4-mini".'),
};

/** A preset in the shipped catalog file. */
export const PresetModelSchema = z
  .object({ ...modelIdentityFields, name: NameSchema, properties: PresetModelPropertiesSchema })
  .strict();

/** A model as a client writes it. The server-set fields are accepted so a read can be sent back, then dropped. */
export const ConfiguredModelInputSchema = z
  .object({
    ...modelIdentityFields,
    name: NameSchema,
    properties: ModelPropertiesInputSchema,
    warning: z.string().optional().describe('Set by the server; ignored on writes.'),
    unavailable: z.boolean().optional().describe('Set by the server; ignored on writes.'),
  })
  .strict()
  .openapi('ConfiguredModelInput');

/** A gateway model is selected by name alone. Not strict, so anything else a client sends is stripped. */
const TrueFoundryConfiguredModelInputSchema = z
  .object({ name: TrueFoundryGatewayNameSchema })
  .openapi('TrueFoundryConfiguredModelInput');

/** A model as the catalog offers it. Its name is loose because gateway names are. */
export const CatalogModelSchema = z
  .object({ ...modelIdentityFields, name: TrueFoundryGatewayNameSchema, properties: CatalogModelPropertiesSchema })
  .strict()
  .openapi('CatalogModel');

/** A model as settings and GET /models return it: what was configured plus what the server works out. */
export const ConfiguredModelOutputSchema = z
  .object({
    ...modelIdentityFields,
    name: TrueFoundryGatewayNameSchema,
    properties: ModelPropertiesOutputSchema,
    warning: z
      .string()
      .min(1)
      .optional()
      .describe('Set when reasoning effort or context length is not configured; may affect TrueForge performance.'),
    unavailable: z
      .boolean()
      .optional()
      .describe('TrueFoundry only: true when the gateway no longer offers this selected model; omitted otherwise.'),
  })
  .strict()
  .openapi('ConfiguredModelOutput');

/** Adds issues when two models share a `model_id` or a `name`. */
export function refineUniqueModels(models: { model_id?: string; name: string }[], ctx: z.RefinementCtx): void {
  uniqueNames(models, ctx);
  const seenModelIds = new Set<string>();
  for (const model of models) {
    if (model.model_id === undefined) {
      continue;
    }
    if (seenModelIds.has(model.model_id)) {
      ctx.addIssue({
        code: 'custom',
        message: `Duplicate model_id "${model.model_id}" — model_ids must be unique within a provider`,
        path: ['models'],
      });
    }
    seenModelIds.add(model.model_id);
  }
}

const ModelProviderAuthSchema = z
  .object({
    api_key: z
      .string()
      .min(1)
      .describe(
        'Provider API key. Responses are redacted; on PUT, a real value sets/rotates and a redacted value keeps the stored key.',
      ),
  })
  .strict()
  .describe('Provider authentication credentials.')
  .openapi('ModelProviderAuth');

const ModelProviderManifestBaseSchema = z
  .object({
    auth: ModelProviderAuthSchema,
    models: z.array(ConfiguredModelInputSchema).min(1).describe('Models exposed by this provider (at least one).'),
  })
  .strict();

/**
 * A well-known provider has no name of its own: it is named after its type, which limits a tenant to
 * one of each because the `(tenant_id, name)` primary key replaces the row rather than adding a
 * sibling. `base_url` defaults to the adapter's endpoint and stays overridable.
 */
function wellKnownProviderSchema<Type extends Exclude<ModelProviderType, 'custom' | 'truefoundry'>>({
  type,
  base_url,
}: {
  type: Type;
  base_url: string;
}) {
  return ModelProviderManifestBaseSchema.extend({
    type: z.literal(type),
    base_url: z.url().default(base_url).describe("Override of the provider's default API base URL."),
  }).strict();
}

const OpenAiModelProviderInputSchema = wellKnownProviderSchema({
  type: 'openai',
  base_url: 'https://api.openai.com/v1',
}).openapi('OpenAIModelProviderInput');

const AnthropicModelProviderInputSchema = wellKnownProviderSchema({
  type: 'anthropic',
  base_url: 'https://api.anthropic.com/v1',
}).openapi('AnthropicModelProviderInput');

const GoogleGeminiModelProviderInputSchema = wellKnownProviderSchema({
  type: 'google-gemini',
  base_url: 'https://generativelanguage.googleapis.com/v1beta',
}).openapi('GoogleGeminiModelProviderInput');

const FireworksModelProviderInputSchema = wellKnownProviderSchema({
  type: 'fireworks',
  base_url: 'https://api.fireworks.ai/inference/v1',
}).openapi('FireworksModelProviderInput');

const ZaiModelProviderInputSchema = wellKnownProviderSchema({
  type: 'zai',
  base_url: 'https://api.z.ai/api/paas/v4',
}).openapi('ZaiModelProviderInput');

const MoonshotModelProviderInputSchema = wellKnownProviderSchema({
  type: 'moonshot',
  base_url: 'https://api.moonshot.ai/v1',
}).openapi('MoonshotModelProviderInput');

const TogetherAIModelProviderInputSchema = wellKnownProviderSchema({
  type: 'together',
  base_url: 'https://api.together.xyz/v1',
}).openapi('TogetherAIModelProviderInput');

const AlibabaModelProviderInputSchema = wellKnownProviderSchema({
  type: 'alibaba',
  base_url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
}).openapi('AlibabaModelProviderInput');

/**
 * TrueFoundry gateway provider account: a client only picks models. `base_url` and each model's details come from the
 * gateway at read time, and models are invoked with the request's own token. Not strict, so a provider that was read
 * can be sent straight back.
 */
const TrueFoundryModelProviderInputSchema = z
  .object({
    type: z.literal('truefoundry'),
    name: TrueFoundryGatewayNameSchema,
    models: z
      .array(TrueFoundryConfiguredModelInputSchema)
      .min(1)
      .describe('Models selected from this gateway account (at least one).'),
  })
  .openapi('TrueFoundryModelProviderInput');

/** The one type a caller names, because only it supplies its own endpoint. */
const CustomModelProviderInputSchema = ModelProviderManifestBaseSchema.extend({
  type: z.literal('custom'),
  name: NameSchema,
  base_url: z.url().describe("Base URL of the provider's API."),
  auth: ModelProviderAuthSchema.optional(),
})
  .strict()
  .openapi('CustomModelProviderInput');

export function refineModelProviderManifest(
  manifest: { models: { model_id?: string; name: string }[] },
  ctx: z.RefinementCtx,
): void {
  refineUniqueModels(manifest.models, ctx);
}

export type ModelProperties = z.infer<typeof ModelPropertiesInputSchema>;

/**
 * Configured provider jsonb (`model_provider.manifest`). Only `custom` carries a name, so the
 * row's key column comes from `modelProviderName` rather than from a field every type repeats.
 */
const ModelProviderBodySchema = z
  .discriminatedUnion('type', [
    OpenAiModelProviderInputSchema,
    AnthropicModelProviderInputSchema,
    GoogleGeminiModelProviderInputSchema,
    FireworksModelProviderInputSchema,
    ZaiModelProviderInputSchema,
    MoonshotModelProviderInputSchema,
    TogetherAIModelProviderInputSchema,
    AlibabaModelProviderInputSchema,
    TrueFoundryModelProviderInputSchema,
    CustomModelProviderInputSchema,
  ])
  .superRefine(refineModelProviderManifest);

export const ModelProviderManifestInputSchema = ModelProviderBodySchema.openapi('ModelProviderManifestInput');

const outputModels = { models: z.array(ConfiguredModelOutputSchema).describe('Models exposed by this provider.') };

/** `ModelProviderManifestInput` as the API returns it: the same providers, with output models. */
export const ModelProviderManifestOutputSchema = z
  .discriminatedUnion('type', [
    z
      .object({ ...OpenAiModelProviderInputSchema.shape, ...outputModels })
      .strict()
      .openapi('OpenAIModelProviderOutput'),
    z
      .object({ ...AnthropicModelProviderInputSchema.shape, ...outputModels })
      .strict()
      .openapi('AnthropicModelProviderOutput'),
    z
      .object({ ...GoogleGeminiModelProviderInputSchema.shape, ...outputModels })
      .strict()
      .openapi('GoogleGeminiModelProviderOutput'),
    z
      .object({ ...FireworksModelProviderInputSchema.shape, ...outputModels })
      .strict()
      .openapi('FireworksModelProviderOutput'),
    z
      .object({ ...ZaiModelProviderInputSchema.shape, ...outputModels })
      .strict()
      .openapi('ZaiModelProviderOutput'),
    z
      .object({ ...MoonshotModelProviderInputSchema.shape, ...outputModels })
      .strict()
      .openapi('MoonshotModelProviderOutput'),
    z
      .object({ ...TogetherAIModelProviderInputSchema.shape, ...outputModels })
      .strict()
      .openapi('TogetherAIModelProviderOutput'),
    z
      .object({ ...AlibabaModelProviderInputSchema.shape, ...outputModels })
      .strict()
      .openapi('AlibabaModelProviderOutput'),
    z
      .object({
        type: z.literal('truefoundry'),
        name: TrueFoundryGatewayNameSchema,
        base_url: z.url().optional().describe('Base URL of the TrueFoundry AI gateway the models are invoked against.'),
        ...outputModels,
      })
      .strict()
      .openapi('TrueFoundryModelProviderOutput'),
    z
      .object({ ...CustomModelProviderInputSchema.shape, ...outputModels })
      .strict()
      .openapi('CustomModelProviderOutput'),
  ])
  .openapi('ModelProviderManifestOutput');

/** The row's key: `custom` and `truefoundry` carry a name of their own. */
export function modelProviderName(provider: ModelProviderManifest | ModelProviderManifestInput): ResourceName {
  return provider.type === 'custom' || provider.type === 'truefoundry' ? provider.name : provider.type;
}

/** A request's provider in the server's shape. A TrueFoundry selection names its models and nothing else. */
export function toModelProviderManifest(input: ModelProviderManifestInput): ModelProviderManifest {
  if (input.type !== 'truefoundry') {
    return input;
  }
  return {
    type: input.type,
    name: input.name,
    models: input.models.map(({ name }) => ({ name, model_id: `${input.name}/${name}`, properties: {} })),
  };
}

/** Settings wire item: identity column plus nested manifest. */
export const ConfiguredModelProviderSchema = z
  .object({
    name: TrueFoundryGatewayNameSchema,
    manifest: ModelProviderManifestOutputSchema,
  })
  .strict()
  .openapi('ConfiguredModelProvider');

export const CreateModelProviderRequestSchema = z
  .object({
    manifest: ModelProviderManifestInputSchema,
  })
  .strict()
  .openapi('CreateModelProviderRequest');

export const UpdateModelProviderRequestSchema = z
  .object({
    manifest: z
      .array(ModelProviderManifestInputSchema)
      .superRefine((manifests, ctx) => {
        uniqueNames(
          manifests.map(manifest => ({ name: modelProviderName(manifest) })),
          ctx,
        );
      })
      .describe('The complete list of providers. Stored providers left out are removed.'),
  })
  .strict()
  .openapi('UpdateModelProviderRequest');

export const GetModelProviderResponseSchema = z
  .object({
    data: ConfiguredModelProviderSchema,
  })
  .openapi('GetModelProviderResponse');

export const ListModelProvidersResponseSchema = z
  .object({
    data: z.array(ConfiguredModelProviderSchema),
  })
  .openapi('ListModelProvidersResponse');

export const DeleteModelProviderResponseSchema = z.object({}).openapi('DeleteModelProviderResponse');

/** Provider identity on the models list read view. */
export const AvailableModelProviderSchema = z
  .object({
    name: z.string().min(1).describe('Configured provider resource name; matches the FQN prefix of `name`.'),
  })
  .strict()
  .describe('Owning configured provider.')
  .openapi('AvailableModelProvider');

/** The settings model in a flat list: fully qualified name plus explicit provider identity for clients. */
export const AvailableModelSchema = z
  .object({
    ...ConfiguredModelOutputSchema.shape,
    name: z
      .string()
      .describe('Fully qualified name `provider_name/model_name`, e.g. "openai/gpt-5-6-sol". Unique within a tenant.'),
    provider: AvailableModelProviderSchema,
  })
  .strict()
  .openapi('AvailableModel');

export const ListAvailableModelsResponseSchema = z
  .object({
    data: z.array(AvailableModelSchema),
  })
  .openapi('ListAvailableModelsResponse');

type ModelProviderManifestInput = z.infer<typeof ModelProviderManifestInputSchema>;
/** The provider document as the server handles and stores it. */
export type ModelProviderManifest =
  | Exclude<ModelProviderManifestInput, { type: 'truefoundry' }>
  | { type: 'truefoundry'; name: string; base_url?: string | undefined; models: ConfiguredModelInput[] };
export type ConfiguredModelInput = z.infer<typeof ConfiguredModelInputSchema>;
export type ConfiguredModelOutput = z.infer<typeof ConfiguredModelOutputSchema>;
export type ConfiguredModelProvider = z.infer<typeof ConfiguredModelProviderSchema>;
export type AutoRouting = z.infer<typeof AutoRoutingSchema>;
export type CatalogAutoRouting = z.infer<typeof CatalogAutoRoutingSchema>;
export type AvailableModel = z.infer<typeof AvailableModelSchema>;

export type CreateModelProviderRequest = z.infer<typeof CreateModelProviderRequestSchema>;
export type UpdateModelProviderRequest = z.infer<typeof UpdateModelProviderRequestSchema>;
