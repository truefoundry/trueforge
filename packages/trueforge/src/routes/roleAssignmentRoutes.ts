/**
 * Role assignment route definitions (mounted at /api/v1/role-assignments).
 * Handlers are registered in apis/roleAssignments.ts.
 */
import { createRoute } from '@hono/zod-openapi';
import { RequestErrorResponseSchema } from '../schemas/errors';
import {
  ListRoleAssignmentsRequestQuerySchema,
  ListRoleAssignmentsResponseSchema,
  UpdateRoleAssignmentsRequestSchema,
  UpdateRoleAssignmentsResponseSchema,
} from '../schemas/roleAssignment';
import { TOKEN_PAGINATION } from './fernExtensions';
import { OpenApiTag } from './openapiTags';

export const listRoleAssignmentsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.USERS],
  summary: 'List role assignments',
  description:
    'List the subjects granted a role on a resource, oldest grant first. Requires read access to an artifact or manage access to a session.',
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
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller cannot manage the session.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Resource not found or not accessible to the caller.',
    },
  },
});

export const updateRoleAssignmentsRoute = createRoute({
  method: 'post',
  path: '/',
  tags: [OpenApiTag.USERS],
  summary: 'Update role assignments',
  description:
    'Grant and revoke session and artifact roles in one atomic request; revokes apply first. Requires manage access to every resource. Changing a role needs a revoke of the existing role.',
  'x-fern-sdk-group-name': ['role_assignments'],
  'x-fern-sdk-method-name': 'update',
  request: {
    body: {
      content: { 'application/json': { schema: UpdateRoleAssignmentsRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: UpdateRoleAssignmentsResponseSchema } },
      description: 'Roles updated.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unauthenticated.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller cannot manage a resource.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Resource not found or not accessible to the caller.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'A subject already holds another role on the resource.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid role, subject or user.',
    },
  },
});
