/**
 * Secret route definitions (mounted at /api/v1/secrets).
 * Handlers are registered in apis/secrets.ts.
 */
import { createRoute } from '@hono/zod-openapi';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { ListSecretsRequestQuerySchema, ListSecretsResponseSchema } from '../schemas/secret';
import { TOKEN_PAGINATION } from './fernExtensions';
import { OpenApiTag } from './openapiTags';

export const listSecretsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.SECRETS],
  summary: 'List secrets',
  description:
    'List the secrets visible to the caller, for use in secret fields. Values are never returned. Deployments without a secret store answer 501.',
  'x-fern-sdk-group-name': ['secrets'],
  'x-fern-sdk-method-name': 'list',
  'x-fern-pagination': TOKEN_PAGINATION,
  request: { query: ListSecretsRequestQuerySchema },
  responses: {
    200: {
      content: { 'application/json': { schema: ListSecretsResponseSchema } },
      description: 'Paginated secrets, without values.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid query parameters or page token.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unauthenticated.',
    },
    501: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'This deployment has no secret store; send secret values directly.',
    },
  },
});
