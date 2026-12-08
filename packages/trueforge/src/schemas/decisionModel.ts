import { z } from '@hono/zod-openapi';
import { NameSchema } from './common';

/** Every type a decision model can have; a test asserts each one has a manifest schema below. */
export const DecisionModelTypeSchema = z.enum(['openai', 'custom']).openapi('DecisionModelType');

export type DecisionModelType = z.infer<typeof DecisionModelTypeSchema>;

const DecisionModelAuthSchema = z
  .object({
    api_key: z
      .string()
      .min(1)
      .describe(
        'Decision model API key. Responses are redacted; on PUT, a real value sets/rotates and a redacted value keeps the stored key.',
      ),
  })
  .strict()
  .openapi('DecisionModelAuth');

const DecisionModelBaseSchema = z
  .object({
    name: NameSchema.describe('Unique within the tenant.'),
    model_id: z.string().min(1).describe('Upstream model identifier sent to the Decisions API.'),
    auth: DecisionModelAuthSchema,
  })
  .strict();

/** `base_url` defaults to OpenAI's endpoint and stays overridable. */
const OpenAiDecisionModelSchema = DecisionModelBaseSchema.extend({
  type: z.literal('openai'),
  base_url: z.url().default('https://api.openai.com/v1').describe("Override of OpenAI's default API base URL."),
})
  .strict()
  .openapi('OpenAIDecisionModel');

/** Any endpoint that implements the OpenAI Decisions API (`POST {base_url}/decisions`). */
const CustomDecisionModelSchema = DecisionModelBaseSchema.extend({
  type: z.literal('custom'),
  base_url: z.url().describe('Base URL of an OpenAI-compatible Decisions API endpoint.'),
})
  .strict()
  .openapi('CustomDecisionModel');

/** Decision model that classifies each turn for Auto routing. */
export const DecisionModelManifestSchema = z
  .discriminatedUnion('type', [OpenAiDecisionModelSchema, CustomDecisionModelSchema])
  .openapi('DecisionModelManifest');

export const ConfiguredDecisionModelSchema = z
  .object({
    name: NameSchema,
    is_default: z.boolean().describe('If true, Auto routes with this decision model. At most one per tenant.'),
    manifest: DecisionModelManifestSchema,
  })
  .strict()
  .openapi('ConfiguredDecisionModel');

export const CreateDecisionModelRequestSchema = z
  .object({ manifest: DecisionModelManifestSchema })
  .strict()
  .openapi('CreateDecisionModelRequest');

export const UpdateDecisionModelRequestSchema = z
  .object({ manifest: DecisionModelManifestSchema })
  .strict()
  .openapi('UpdateDecisionModelRequest');

export const PatchDecisionModelRequestSchema = z
  .object({
    is_default: z
      .boolean()
      .describe('True makes this the decision model Auto uses, replacing any other; false clears it.'),
  })
  .strict()
  .openapi('PatchDecisionModelRequest');

export const GetDecisionModelResponseSchema = z
  .object({ data: ConfiguredDecisionModelSchema })
  .openapi('GetDecisionModelResponse');

export const ListDecisionModelsResponseSchema = z
  .object({ data: z.array(ConfiguredDecisionModelSchema) })
  .openapi('ListDecisionModelsResponse');

export const DeleteDecisionModelResponseSchema = z.object({}).openapi('DeleteDecisionModelResponse');

export type DecisionModelManifest = z.infer<typeof DecisionModelManifestSchema>;
export type ConfiguredDecisionModel = z.infer<typeof ConfiguredDecisionModelSchema>;
export type CreateDecisionModelRequest = z.infer<typeof CreateDecisionModelRequestSchema>;
export type PatchDecisionModelRequest = z.infer<typeof PatchDecisionModelRequestSchema>;
export type UpdateDecisionModelRequest = z.infer<typeof UpdateDecisionModelRequestSchema>;
