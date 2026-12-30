/** Secret fields inside manifests, and the secrets a caller can pick for them. */
import { z } from '@hono/zod-openapi';
import { TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { PAGE_LIMIT } from './common';

const LIST_SECRETS_PAGE_LIMIT = 100;

/** Marks a string field as a secret. The deployment's secret store decides which form it accepts. */
export function secretFieldSchema({ description }: { description: string }) {
  return z
    .string()
    .min(1)
    .openapi({
      format: 'password',
      description: `${description} A \`tfy-secret://\` reference in TrueFoundry mode, otherwise the value itself. Values are redacted in responses; on PUT, a redacted value keeps the stored secret.`,
    });
}

/** Systems that can hold the secrets; add a member per provider. */
export const SecretProviderTypeSchema = z.enum(['truefoundry']).openapi('SecretProviderType');

export const SecretProviderSchema = z
  .object({ type: SecretProviderTypeSchema })
  .describe('Provider that holds the secret.')
  .openapi('SecretProvider');

export const SecretSchema = z
  .object({
    ref: z.string().describe('Reference to send in secret fields.'),
    name: z.string().describe('Group and key of the secret.'),
    provider: SecretProviderSchema,
  })
  .openapi('Secret');

export const ListSecretsRequestQuerySchema = z
  .object({
    query: z.string().trim().min(1).max(200).optional().describe('Case-insensitive substring match on the name.'),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(LIST_SECRETS_PAGE_LIMIT)
      .optional()
      .default(PAGE_LIMIT)
      .describe(`Page size. Defaults to ${String(PAGE_LIMIT)}, max ${String(LIST_SECRETS_PAGE_LIMIT)}.`),
    page_token: z.string().optional().describe('Opaque token from a previous response `next_page_token`.'),
  })
  .openapi('ListSecretsRequestQuery');

export const ListSecretsResponseSchema = z
  .object({
    data: z.array(SecretSchema),
    pagination: TokenPaginationSchema,
  })
  .openapi('ListSecretsResponse');

export type Secret = z.infer<typeof SecretSchema>;
