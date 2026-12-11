/**
 * Internal permissions route definitions (mounted at /api/internal).
 */
import { createRoute } from '@hono/zod-openapi';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { ListPermissionsRequestSchema, ListPermissionsResponseSchema } from '../schemas/permissions';
import { OpenApiTag } from './openapiTags';

export const listPermissionsRoute = createRoute({
  method: 'post',
  path: '/list-permissions',
  tags: [OpenApiTag.INTERNAL],
  summary: 'List permissions for resources',
  description: 'Return granted actions for the requested resources.',
  'x-fern-sdk-group-name': ['internal'],
  'x-fern-sdk-method-name': 'list_permissions',
  'x-excluded': true,
  request: {
    body: {
      content: { 'application/json': { schema: ListPermissionsRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListPermissionsResponseSchema } },
      description: 'One `{ type, permissions }` entry per requested resource type, in request order.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid Bearer token or auth cookie',
    },
  },
});
