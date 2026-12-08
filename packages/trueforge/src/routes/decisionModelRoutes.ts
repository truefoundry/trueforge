import { createRoute, z } from '@hono/zod-openapi';
import {
  CreateDecisionModelRequestSchema,
  DeleteDecisionModelResponseSchema,
  GetDecisionModelResponseSchema,
  ListDecisionModelsResponseSchema,
  PatchDecisionModelRequestSchema,
  UpdateDecisionModelRequestSchema,
} from '../schemas/decisionModel';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { OpenApiTag } from './openapiTags';

const DecisionModelNameParamsSchema = z.object({
  name: z.string().min(1).describe('Decision model name.'),
});

export const listDecisionModelsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.MODELS],
  summary: 'List decision models',
  description: 'All configured decision models. `auth.api_key` is redacted.',
  'x-fern-sdk-group-name': ['settings', 'decisionModels'],
  'x-fern-sdk-method-name': 'list',
  responses: {
    200: {
      content: { 'application/json': { schema: ListDecisionModelsResponseSchema } },
      description: 'All configured decision models.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid Bearer token or auth cookie.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Authenticated but not an admin.',
    },
  },
});

export const createDecisionModelRoute = createRoute({
  method: 'post',
  path: '/',
  tags: [OpenApiTag.MODELS],
  summary: 'Create a decision model',
  description:
    'Fails if `name` is already taken. The first decision model becomes the default Auto uses. ' +
    '`auth.api_key`: a real value is required; redacted with no stored secret returns 400.',
  'x-fern-sdk-group-name': ['settings', 'decisionModels'],
  'x-fern-sdk-method-name': 'create',
  request: {
    body: {
      content: { 'application/json': { schema: CreateDecisionModelRequestSchema } },
      required: true,
    },
  },
  responses: {
    201: {
      content: { 'application/json': { schema: GetDecisionModelResponseSchema } },
      description: 'The created decision model.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body, blocked base URL, or redacted API key with no stored secret to keep.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'A decision model with this name already exists, or the default changed concurrently.',
    },
  },
});

export const putDecisionModelRoute = createRoute({
  method: 'put',
  path: '/',
  tags: [OpenApiTag.MODELS],
  summary: 'Create or replace a decision model',
  description:
    'Upserts by `name`. The first decision model becomes the default Auto uses; replacing never moves it. ' +
    '`auth.api_key`: real value sets/rotates; redacted keeps existing (400 if none).',
  'x-fern-sdk-group-name': ['settings', 'decisionModels'],
  'x-fern-sdk-method-name': 'create_or_update',
  request: {
    body: {
      content: { 'application/json': { schema: UpdateDecisionModelRequestSchema } },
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
      description: 'Invalid request body, blocked base URL, or redacted API key with no stored secret to keep.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'The default changed concurrently.',
    },
  },
});

export const patchDecisionModelRoute = createRoute({
  method: 'patch',
  path: '/{name}',
  tags: [OpenApiTag.MODELS],
  summary: 'Update decision model flags',
  description: 'Make a decision model the one Auto uses, or clear it. At most one per tenant is the default.',
  'x-fern-sdk-group-name': ['settings', 'decisionModels'],
  'x-fern-sdk-method-name': 'update',
  request: {
    params: DecisionModelNameParamsSchema,
    body: {
      content: { 'application/json': { schema: PatchDecisionModelRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetDecisionModelResponseSchema } },
      description: 'The updated decision model.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Decision model not found.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'The default changed concurrently.',
    },
  },
});

export const deleteDecisionModelRoute = createRoute({
  method: 'delete',
  path: '/{name}',
  tags: [OpenApiTag.MODELS],
  summary: 'Delete a decision model',
  description: 'Rejected for the default decision model; make another the default or clear the flag first.',
  'x-fern-sdk-group-name': ['settings', 'decisionModels'],
  'x-fern-sdk-method-name': 'delete',
  request: {
    params: DecisionModelNameParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: DeleteDecisionModelResponseSchema } },
      description: 'Decision model deleted.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Decision model not found.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'The decision model is the default.',
    },
  },
});
