import { z } from '@hono/zod-openapi';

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

/** OpenAI Decisions API endpoint that classifies each turn for Auto routing. */
export const DecisionModelManifestSchema = z
  .object({
    model_id: z.string().min(1).describe('Upstream model identifier sent to the Decisions API.'),
    base_url: z.url().describe('Base URL of the Decisions API endpoint.'),
    auth: DecisionModelAuthSchema,
  })
  .strict()
  .openapi('DecisionModelManifest');

export const GetDecisionModelResponseSchema = z
  .object({
    data: DecisionModelManifestSchema,
  })
  .openapi('GetDecisionModelResponse');

export type DecisionModelManifest = z.infer<typeof DecisionModelManifestSchema>;
