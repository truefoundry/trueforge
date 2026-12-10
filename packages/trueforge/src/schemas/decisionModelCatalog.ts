/**
 * Shipped decision-model-catalog.yaml schemas (discovery presets). Separate from
 * configured manifests in decisionModel.ts.
 */
import { z } from '@hono/zod-openapi';
import { uniqueTypes } from './common';
import { DecisionModelTypeSchema } from './decisionModel';

/** Catalog entries list presets for well-known types only; `custom` is a sentinel. */
export const CatalogWellKnownDecisionModelTypeSchema = DecisionModelTypeSchema.exclude(['custom']).openapi(
  'CatalogWellKnownDecisionModelType',
);

/** A preset model under a well-known type. The endpoint is the type's default, so only the model is listed. */
export const CatalogDecisionModelSchema = z
  .object({
    model_id: z.string().min(1).describe('Upstream model identifier sent to the Decisions API.'),
  })
  .strict()
  .openapi('CatalogDecisionModel');

export const CatalogWellKnownDecisionModelProviderSchema = z
  .object({
    type: CatalogWellKnownDecisionModelTypeSchema,
    logo: z.url().optional().describe('URL of the provider logo asset.'),
    models: z.array(CatalogDecisionModelSchema).describe('Preset decision models.'),
  })
  .strict()
  .openapi('CatalogWellKnownDecisionModelProvider');

/** Sentinel for the custom-endpoint form; the caller supplies the model and endpoint. */
export const CatalogCustomDecisionModelProviderSchema = z
  .object({
    type: z.literal('custom'),
  })
  .strict()
  .openapi('CatalogCustomDecisionModelProvider');

export const CatalogDecisionModelProviderSchema = z
  .union([CatalogWellKnownDecisionModelProviderSchema, CatalogCustomDecisionModelProviderSchema])
  .openapi('CatalogDecisionModelProvider');

export const DecisionModelCatalogFileSchema = z
  .object({
    providers: z.array(CatalogWellKnownDecisionModelProviderSchema),
  })
  .strict()
  .superRefine((file, ctx) => {
    uniqueTypes(file.providers, ctx);
    for (const provider of file.providers) {
      const seen = new Set<string>();
      for (const model of provider.models) {
        if (seen.has(model.model_id)) {
          ctx.addIssue({ code: 'custom', message: `Duplicate model_id "${model.model_id}" under "${provider.type}"` });
        }
        seen.add(model.model_id);
      }
    }
  });

export const GetDecisionModelCatalogResponseSchema = z
  .object({
    data: z.array(CatalogDecisionModelProviderSchema),
  })
  .openapi('GetDecisionModelCatalogResponse');

export type CatalogWellKnownDecisionModelProvider = z.infer<typeof CatalogWellKnownDecisionModelProviderSchema>;
export type CatalogDecisionModelProvider = z.infer<typeof CatalogDecisionModelProviderSchema>;
