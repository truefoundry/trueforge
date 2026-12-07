import { createRoute } from '@hono/zod-openapi';
import { DecisionModelManifestSchema, GetDecisionModelResponseSchema } from '../schemas/decisionModel';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { OpenApiTag } from './openapiTags';

export const getDecisionModelRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.MODELS],
  summary: 'Get the decision model',
  description: 'The decision model configured for this tenant. `auth.api_key` is redacted.',
  'x-fern-sdk-group-name': ['settings', 'decisionModels'],
  'x-fern-sdk-method-name': 'get',
  responses: {
    200: {
      content: { 'application/json': { schema: GetDecisionModelResponseSchema } },
      description: 'The configured decision model.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid Bearer token or auth cookie.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Authenticated but not an admin.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'No decision model configured.',
    },
  },
});

export const putDecisionModelRoute = createRoute({
  method: 'put',
  path: '/',
  tags: [OpenApiTag.MODELS],
  summary: 'Create or replace the decision model',
  description:
    'Upserts the single decision model for this tenant. ' +
    '`auth.api_key`: real value sets/rotates; redacted keeps existing (400 if none).',
  'x-fern-sdk-group-name': ['settings', 'decisionModels'],
  'x-fern-sdk-method-name': 'create_or_update',
  request: {
    body: {
      content: { 'application/json': { schema: DecisionModelManifestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetDecisionModelResponseSchema } },
      description: 'The saved decision model.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body, or redacted API key with no stored secret to keep.',
    },
  },
});
