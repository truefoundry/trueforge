/**
 * Role assignment route definitions (mounted at /api/v1/role-assignments).
 * Handlers are registered in apis/roleAssignments.ts.
 */
import { createRoute } from '@hono/zod-openapi';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { ListRoleAssignmentsRequestQuerySchema, ListRoleAssignmentsResponseSchema } from '../schemas/roleAssignment';
import { TOKEN_PAGINATION } from './fernExtensions';
import { OpenApiTag } from './openapiTags';

export const listRoleAssignmentsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.USERS],
  summary: 'List role assignments',
  description:
    'List the subjects granted a role on a resource, oldest grant first. Requires read access to the resource.',
  'x-fern-sdk-group-name': ['role_assignments'],
  'x-fern-sdk-method-name': 'list',
  'x-fern-pagination': TOKEN_PAGINATION,
  request: {
    query: ListRoleAssignmentsRequestQuerySchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListRoleAssignmentsResponseSchema } },
      description: 'Paginated role assignments.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid query parameters or page token.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unauthenticated.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Resource not found or not readable by the caller.',
    },
  },
});
