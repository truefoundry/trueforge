import { z } from '@hono/zod-openapi';
import { DecisionModelManifestSchema } from './decisionModel';

export const CatalogDecisionModelSchema = DecisionModelManifestSchema.omit({ auth: true })
  .extend({ logo: z.url().optional().describe('URL of the decision model logo asset.') })
  .strict()
  .openapi('CatalogDecisionModel');

export const DecisionModelCatalogFileSchema = z
  .object({
    decision_models: z.array(CatalogDecisionModelSchema),
  })
  .strict();

export const GetDecisionModelCatalogResponseSchema = z
  .object({
    data: z.array(CatalogDecisionModelSchema),
  })
  .openapi('GetDecisionModelCatalogResponse');

export type CatalogDecisionModel = z.infer<typeof CatalogDecisionModelSchema>;
