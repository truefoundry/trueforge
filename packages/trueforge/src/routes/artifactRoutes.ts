/**
 * Artifact route definitions (mounted at /api/v1/artifacts).
 * Handlers are registered in apis/artifacts.ts.
 */
import { createRoute, z } from '@hono/zod-openapi';
import {
  DeleteArtifactResponseSchema,
  GetArtifactResponseSchema,
  ListArtifactFilesRequestQuerySchema,
  ListArtifactFilesResponseSchema,
  ListArtifactsRequestQuerySchema,
  ListArtifactsResponseSchema,
  UpdateArtifactRequestSchema,
  UpdateArtifactResponseSchema,
} from '../schemas/artifact';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { TOKEN_PAGINATION } from './fernExtensions';
import { OpenApiTag } from './openapiTags';

const ArtifactIdParamsSchema = z.object({
  artifact_id: z.string().min(1).describe('Artifact identifier.'),
});

export const listArtifactsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.ARTIFACTS],
  summary: 'List artifacts',
  description:
    'List artifacts the caller can read (created by them or shared with them), most recently updated first. Optionally filter by name substring.',
  'x-fern-sdk-group-name': ['artifacts'],
  'x-fern-sdk-method-name': 'list',
  'x-fern-pagination': TOKEN_PAGINATION,
  request: {
    query: ListArtifactsRequestQuerySchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListArtifactsResponseSchema } },
      description: 'Paginated artifacts.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid query parameters or page token.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unauthenticated.',
    },
  },
});

export const getArtifactRoute = createRoute({
  method: 'get',
  path: '/{artifact_id}',
  tags: [OpenApiTag.ARTIFACTS],
  summary: 'Get an artifact',
  description: 'Get an artifact with its files metadata.',
  'x-fern-sdk-group-name': ['artifacts'],
  'x-fern-sdk-method-name': 'get',
  request: {
    params: ArtifactIdParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetArtifactResponseSchema } },
      description: 'Artifact.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unauthenticated.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller does not have access to the artifact.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Artifact not found.',
    },
  },
});

export const listArtifactFilesRoute = createRoute({
  method: 'get',
  path: '/{artifact_id}/files',
  tags: [OpenApiTag.ARTIFACTS],
  summary: 'List artifact files',
  description: "List one directory of the artifact's files, with download URLs for files.",
  'x-fern-sdk-group-name': ['artifacts'],
  'x-fern-sdk-method-name': 'list_files',
  'x-fern-request-name': 'ListArtifactFilesRequest',
  request: {
    params: ArtifactIdParamsSchema,
    query: ListArtifactFilesRequestQuerySchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListArtifactFilesResponseSchema } },
      description: 'Files and directories directly under the path.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid path.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unauthenticated.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller does not have access to the artifact.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Artifact, its files, or the path not found.',
    },
  },
});

export const updateArtifactRoute = createRoute({
  method: 'post',
  path: '/{artifact_id}/update',
  tags: [OpenApiTag.ARTIFACTS],
  summary: 'Update an artifact',
  description: 'Update an artifact.',
  'x-fern-sdk-group-name': ['artifacts'],
  'x-fern-sdk-method-name': 'update',
  request: {
    params: ArtifactIdParamsSchema,
    body: {
      content: { 'application/json': { schema: UpdateArtifactRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: UpdateArtifactResponseSchema } },
      description: 'Artifact updated.',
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
      description: 'Caller lacks WRITE access to the artifact.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Artifact not found.',
    },
  },
});

export const deleteArtifactRoute = createRoute({
  method: 'delete',
  path: '/{artifact_id}',
  tags: [OpenApiTag.ARTIFACTS],
  summary: 'Delete an artifact',
  description:
    'Delete an artifact with its versions, stored files and access grants. Only its creator or a manager may delete it.',
  'x-fern-sdk-group-name': ['artifacts'],
  'x-fern-sdk-method-name': 'delete',
  request: {
    params: ArtifactIdParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: DeleteArtifactResponseSchema } },
      description: 'Artifact and its files deleted.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unauthenticated.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller lacks MANAGE access to the artifact.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Artifact not found.',
    },
  },
});
