/**
 * Shipped model-catalog.yaml schemas (discovery presets). Separate from
 * configured provider manifests in modelProvider.ts.
 */
import { z } from '@hono/zod-openapi';
import { uniqueTypes } from './common';
import {
  CatalogModelSchema,
  ModelProviderTypeSchema,
  PresetModelSchema,
  ReasoningEffortSchema,
  refineUniqueModels,
  TrueFoundryGatewayNameSchema,
} from './modelProvider';

/**
 * Catalog entry. Well-known types list model presets; `custom` is a sentinel that
 * carries `supported_reasoning_efforts` for the custom-provider settings form.
 * `truefoundry` is TrueFoundry-managed (not a user-savable preset), so it is excluded.
 */
export const CatalogWellKnownModelProviderTypeSchema = ModelProviderTypeSchema.exclude([
  'custom',
  'truefoundry',
]).openapi('CatalogWellKnownModelProviderType');

const logoField = { logo: z.url().optional().describe('URL of the provider logo asset') };

/** What every catalog provider that lists models has in common. */
const CatalogModelProviderBaseSchema = z
  .object({ ...logoField, models: z.array(CatalogModelSchema).describe('Models this provider offers.') })
  .strict();

export const CatalogWellKnownModelProviderSchema = CatalogModelProviderBaseSchema.extend({
  type: CatalogWellKnownModelProviderTypeSchema,
})
  .strict()
  .openapi('CatalogWellKnownModelProvider');

export const CatalogCustomModelProviderSchema = z
  .object({
    type: z.literal('custom'),
    supported_reasoning_efforts: z
      .array(ReasoningEffortSchema)
      .describe('Supported reasoning-effort values for this provider'),
  })
  .strict()
  .openapi('CatalogCustomModelProvider');

export const CatalogTrueFoundryModelProviderSchema = CatalogModelProviderBaseSchema.extend({
  type: z.literal('truefoundry'),
  name: TrueFoundryGatewayNameSchema,
})
  .strict()
  .openapi('CatalogTrueFoundryModelProvider');

export const CatalogModelProviderSchema = z
  .union([CatalogWellKnownModelProviderSchema, CatalogCustomModelProviderSchema, CatalogTrueFoundryModelProviderSchema])
  .openapi('CatalogModelProvider');

/** A provider in the shipped file, before the API adds Auto routing support to its models. */
const PresetModelProviderSchema = z
  .object({
    ...logoField,
    type: CatalogWellKnownModelProviderTypeSchema,
    models: z.array(PresetModelSchema),
  })
  .strict();

export const ModelCatalogFileSchema = z
  .object({
    providers: z.array(PresetModelProviderSchema),
  })
  .strict()
  .superRefine((file, ctx) => {
    uniqueTypes(file.providers, ctx);
    for (const provider of file.providers) {
      refineUniqueModels(provider.models, ctx);
    }
  });

export const GetModelProviderCatalogResponseSchema = z
  .object({
    data: z.array(CatalogModelProviderSchema),
  })
  .openapi('GetModelProviderCatalogResponse');

export type PresetModelProvider = z.infer<typeof PresetModelProviderSchema>;
export type CatalogTrueFoundryModelProvider = z.infer<typeof CatalogTrueFoundryModelProviderSchema>;
export type CatalogModelProvider = z.infer<typeof CatalogModelProviderSchema>;
