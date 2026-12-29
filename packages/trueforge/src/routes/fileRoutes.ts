/**
 * File route definitions (mounted at /api/v1/files).
 * Handlers are registered in apis/files.ts.
 */
import { createRoute } from '@hono/zod-openapi';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { ListFilesRequestQuerySchema, ListFilesResponseSchema } from '../schemas/file';
import { OpenApiTag } from './openapiTags';

export const listFilesRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.FILES],
  summary: 'List files',
  description: 'Get files used in a session, each with its content or a short-lived download URL.',
  'x-fern-sdk-group-name': ['files'],
  'x-fern-sdk-method-name': 'list',
  request: {
    query: ListFilesRequestQuerySchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListFilesResponseSchema } },
      description: 'Files used in the session.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid query parameters.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unauthenticated.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller cannot read this session.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Session not found.',
    },
  },
});
