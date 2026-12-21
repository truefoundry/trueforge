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

export type ModelProviderType = z.infer<typeof ModelProviderTypeSchema>;

export const ReasoningEffortSchema = z.enum(SUPPORTED_REASONING_EFFORTS).openapi('ReasoningEffort');

export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const ModelPropertiesSchema = z
  .object({
    context_length: z.number().int().positive().optional().describe('Maximum context window size in tokens.'),
    max_output_tokens: z.number().int().positive().optional().describe('Maximum output tokens the model can generate.'),
    reasoning_efforts: z
      .array(ReasoningEffortSchema)
      .min(1)
      .optional()
      .describe('Supported reasoning-effort values for this model.'),
  })
  .strict()
  .describe('Optional model capability metadata.')
  .openapi('ModelProperties');

export const AutoRoutingCategorySchema = z
  .enum(ROOT_ROUTING_CATEGORIES)
  .describe('A routing category a model can serve.')
  .openapi('AutoRoutingCategory');

export const AutoRoutingSchema = z
  .discriminatedUnion('supported', [
    z
      .object({
        supported: z.literal(true).describe('The model supports Auto routing.'),
        categories: z.array(AutoRoutingCategorySchema).min(1).describe('Categories the model can serve.'),
        enabled: z.boolean().describe("Whether the model is in the tenant's Auto candidate list."),
      })
      .strict()
      .openapi('SupportedAutoRouting'),
    z
      .object({
        supported: z.literal(false).describe('The model does not support Auto routing.'),
        unsupported_reason: z.string().min(1).describe('Why the model does not support Auto routing.'),
      })
      .strict()
      .openapi('UnsupportedAutoRouting'),
  ])
  .describe('Whether the model supports Auto routing and, if so, how.')
  .openapi('AutoRouting');

/** Returned by GET /models: the configured properties plus the computed, read-only `auto_routing`. */
export const ResolvedModelPropertiesSchema = z
  .object({ ...ModelPropertiesSchema.shape, auto_routing: AutoRoutingSchema })
  .strict()
  .describe('Model capability metadata and Auto routing support.')
  .openapi('ResolvedModelProperties');

/**
 * One half of a fully qualified `provider/model` name. Names are spelled as the gateway spells them (dots and
 * underscores included), so they skip the local resource-name rule. Only `/` is reserved, since it separates the halves.
 */
export const FqnSegmentSchema = z
  .string()
  .min(1)
  .regex(/^[^/\s]+$/, 'must not contain "/" or whitespace')
  .describe('One half of a `provider/model` name.')
  .openapi('FqnSegment');

export const ConfiguredModelSchema = z
  .object({
    model_id: z.string().min(1).describe('Upstream, provider-specific identifier sent to the provider API.'),
    name: NameSchema,
    canonical_model: z.string().min(1).optional().describe('Provider-neutral model id, e.g. "openai/gpt-5-4-mini".'),
    properties: ModelPropertiesSchema,
  })
  .strict()
  .openapi('ConfiguredModel');

/** A gateway model: a configured model named the way the gateway spells it. */
export const TrueFoundryConfiguredModelSchema = ConfiguredModelSchema.extend({
  name: FqnSegmentSchema,
})
  .strict()
  .openapi('TrueFoundryConfiguredModel');

/** Returned by GET /settings/model-providers: a gateway model plus read-only availability. */
export const ResolvedTrueFoundryConfiguredModelSchema = z
  .object({
    ...TrueFoundryConfiguredModelSchema.shape,
    available: z.boolean().optional().describe('False when a selected model is no longer available in the gateway.'),
  })
  .strict()
  .openapi('ResolvedTrueFoundryConfiguredModel');

/** Adds issues when two models share a `model_id` or a `name`. */
export function refineUniqueModels(models: { model_id: string; name: string }[], ctx: z.RefinementCtx): void {
  uniqueNames(models, ctx);
  const seenModelIds = new Set<string>();
  for (const model of models) {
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
    models: z.array(ConfiguredModelSchema).min(1).describe('Models exposed by this provider (at least one).'),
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

const OpenAiModelProviderSchema = wellKnownProviderSchema({
  type: 'openai',
  base_url: 'https://api.openai.com/v1',
}).openapi('OpenAIModelProvider');

const AnthropicModelProviderSchema = wellKnownProviderSchema({
  type: 'anthropic',
  base_url: 'https://api.anthropic.com/v1',
}).openapi('AnthropicModelProvider');

const GoogleGeminiModelProviderSchema = wellKnownProviderSchema({
  type: 'google-gemini',
  base_url: 'https://generativelanguage.googleapis.com/v1beta',
}).openapi('GoogleGeminiModelProvider');

const FireworksModelProviderSchema = wellKnownProviderSchema({
  type: 'fireworks',
  base_url: 'https://api.fireworks.ai/inference/v1',
}).openapi('FireworksModelProvider');

const ZaiModelProviderSchema = wellKnownProviderSchema({
  type: 'zai',
  base_url: 'https://api.z.ai/api/paas/v4',
}).openapi('ZaiModelProvider');

const MoonshotModelProviderSchema = wellKnownProviderSchema({
  type: 'moonshot',
  base_url: 'https://api.moonshot.ai/v1',
}).openapi('MoonshotModelProvider');

const TogetherAIModelProviderSchema = wellKnownProviderSchema({
  type: 'together',
  base_url: 'https://api.together.xyz/v1',
}).openapi('TogetherAIModelProvider');

const AlibabaModelProviderSchema = wellKnownProviderSchema({
  type: 'alibaba',
  base_url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
}).openapi('AlibabaModelProvider');

/**
 * TrueFoundry gateway provider account. Stored rows hold only `name` and selected `models`;
 * `base_url` and `auth` are populated from the gateway at read time and never persisted.
 */
const TrueFoundryModelProviderSchema = ModelProviderManifestBaseSchema.extend({
  type: z.literal('truefoundry'),
  name: FqnSegmentSchema,
  models: z
    .array(TrueFoundryConfiguredModelSchema)
    .min(1)
    .describe('Models selected from this gateway account (at least one).'),
  base_url: z.url().optional().describe('Base URL of the TrueFoundry AI gateway the models are invoked against.'),
  auth: ModelProviderAuthSchema.optional(),
})
  .strict()
  .openapi('TrueFoundryModelProvider');

const ResolvedTrueFoundryModelProviderSchema = z
  .object({
    ...TrueFoundryModelProviderSchema.shape,
    models: z
      .array(ResolvedTrueFoundryConfiguredModelSchema)
      .min(1)
      .describe('Models selected from this gateway account (at least one).'),
  })
  .strict()
  .openapi('ResolvedTrueFoundryModelProvider');

/** The one type a caller names, because only it supplies its own endpoint. */
const CustomModelProviderSchema = ModelProviderManifestBaseSchema.extend({
  type: z.literal('custom'),
  name: NameSchema,
  base_url: z.url().describe("Base URL of the provider's API."),
  auth: ModelProviderAuthSchema.optional(),
})
  .strict()
  .openapi('CustomModelProvider');

export function refineModelProviderManifest(
  manifest: { models: { model_id: string; name: string }[] },
  ctx: z.RefinementCtx,
): void {
  refineUniqueModels(manifest.models, ctx);
}

export type ModelProperties = z.infer<typeof ModelPropertiesSchema>;

/**
 * Configured provider jsonb (`model_provider.manifest`). Only `custom` carries a name, so the
 * row's key column comes from `modelProviderName` rather than from a field every type repeats.
 */
const ModelProviderBodySchema = z
  .discriminatedUnion('type', [
    OpenAiModelProviderSchema,
    AnthropicModelProviderSchema,
    GoogleGeminiModelProviderSchema,
    FireworksModelProviderSchema,
    ZaiModelProviderSchema,
    MoonshotModelProviderSchema,
    TogetherAIModelProviderSchema,
    AlibabaModelProviderSchema,
    TrueFoundryModelProviderSchema,
    CustomModelProviderSchema,
  ])
  .superRefine(refineModelProviderManifest);

export const ModelProviderManifestSchema = ModelProviderBodySchema.openapi('ModelProviderManifest');

/** Read view of a configured provider manifest: carries read-only `available` on TrueFoundry models. */
export const ConfiguredModelProviderManifestSchema = z
  .discriminatedUnion('type', [
    OpenAiModelProviderSchema,
    AnthropicModelProviderSchema,
    GoogleGeminiModelProviderSchema,
    FireworksModelProviderSchema,
    ZaiModelProviderSchema,
    MoonshotModelProviderSchema,
    TogetherAIModelProviderSchema,
    AlibabaModelProviderSchema,
    ResolvedTrueFoundryModelProviderSchema,
    CustomModelProviderSchema,
  ])
  .superRefine(refineModelProviderManifest)
  .openapi('ConfiguredModelProviderManifest');

/** The row's key: `custom` and `truefoundry` carry a name of their own. */
export function modelProviderName(provider: ModelProviderManifest): ResourceName {
  return provider.type === 'custom' || provider.type === 'truefoundry' ? provider.name : provider.type;
}

/** Settings wire item: identity column plus nested manifest. */
export const ConfiguredModelProviderSchema = z
  .object({
    name: FqnSegmentSchema,
    manifest: ConfiguredModelProviderManifestSchema,
  })
  .strict()
  .openapi('ConfiguredModelProvider');

export const CreateModelProviderRequestSchema = z
  .object({
    manifest: ModelProviderManifestSchema,
  })
  .strict()
  .openapi('CreateModelProviderRequest');

export const UpdateModelProviderRequestSchema = z
  .object({
    manifest: ModelProviderManifestSchema,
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

/** Read view over configured providers: FQN plus explicit provider identity for clients. */
export const AvailableModelSchema = z
  .object({
    name: z
      .string()
      .describe('Fully qualified name `provider_name/model_name`, e.g. "openai/gpt-5-6-sol". Unique within a tenant.'),
    model_id: z.string().describe('Upstream, provider-specific identifier sent to the provider API.'),
    provider: AvailableModelProviderSchema,
    canonical_model: z.string().min(1).nullable().describe('Provider-neutral model id; null when unknown.'),
    properties: ResolvedModelPropertiesSchema,
    warning: z
      .string()
      .min(1)
      .optional()
      .describe('Set when reasoning effort or context length is not configured; may affect TrueForge performance.'),
  })
  .strict()
  .openapi('AvailableModel');

export const ListAvailableModelsResponseSchema = z
  .object({
    data: z.array(AvailableModelSchema),
  })
  .openapi('ListAvailableModelsResponse');

export type ModelProviderManifest = z.infer<typeof ModelProviderManifestSchema>;
export type ConfiguredModelProviderManifest = z.infer<typeof ConfiguredModelProviderManifestSchema>;
export type ConfiguredModelProvider = z.infer<typeof ConfiguredModelProviderSchema>;
export type CreateModelProviderRequest = z.infer<typeof CreateModelProviderRequestSchema>;
export type UpdateModelProviderRequest = z.infer<typeof UpdateModelProviderRequestSchema>;
export type AvailableModelProvider = z.infer<typeof AvailableModelProviderSchema>;
export type AutoRouting = z.infer<typeof AutoRoutingSchema>;
export type AvailableModel = z.infer<typeof AvailableModelSchema>;
