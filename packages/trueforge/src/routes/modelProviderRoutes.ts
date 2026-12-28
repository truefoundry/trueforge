/**
 * Model-provider admin route definitions (mounted at /api/v1/settings/model-providers).
 * Discovery catalog lives at GET /api/v1/catalogs/model-providers.
 * Handlers are registered in apis/modelProviders.ts.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { RequestErrorResponseSchema } from '../schemas/errors';
import {
  CreateModelProviderRequestSchema,
  DeleteModelProviderResponseSchema,
  GetModelProviderResponseSchema,
  ListModelProvidersResponseSchema,
  UpdateModelProviderRequestSchema,
} from '../schemas/modelProvider';
import { OpenApiTag } from './openapiTags';

const ModelProviderNameParamsSchema = z.object({
  name: z.string().min(1).describe('Model provider name.'),
});

const ModelProviderModelParamsSchema = ModelProviderNameParamsSchema.extend({
  model_name: z.string().min(1).describe('Name of the model within the provider.'),
});

export const listModelProvidersRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.MODELS],
  summary: 'List configured model providers',
  description: 'All configured providers with nested manifests.',
  'x-fern-sdk-group-name': ['settings', 'modelProviders'],
  'x-fern-sdk-method-name': 'list',
  responses: {
    200: {
      content: { 'application/json': { schema: ListModelProvidersResponseSchema } },
      description: 'All configured model providers',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'OIDC is configured and the request has no valid session cookie.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'OIDC is configured and the caller is authenticated but not an admin.',
    },
  },
});

export const createModelProviderRoute = createRoute({
  method: 'post',
  path: '/',
  tags: [OpenApiTag.MODELS],
  summary: 'Create a model provider',
  description:
    'Creates a provider (models included). Fails if `name` is already taken. Well-known types use `type` as `name` (one each); ' +
    '`custom` is named by the caller. `auth.api_key`: real value required; redacted with no stored secret returns 400.',
  'x-fern-sdk-group-name': ['settings', 'modelProviders'],
  'x-fern-sdk-method-name': 'create',
  request: {
    body: {
      content: { 'application/json': { schema: CreateModelProviderRequestSchema } },
      required: true,
    },
  },
  responses: {
    201: {
      content: { 'application/json': { schema: GetModelProviderResponseSchema } },
      description: 'The created provider',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body, or redacted API key with no stored secret to keep.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'A model provider with this name already exists.',
    },
    424: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unsupported operation because the model providers are managed by external system',
    },
  },
});

export const putModelProviderRoute = createRoute({
  method: 'put',
  path: '/',
  tags: [OpenApiTag.MODELS],
  summary: 'Replace all model providers',
  description:
    'Saves the complete list of providers and their models, all or nothing. Providers left out are removed. ' +
    '`auth.api_key`: real value sets/rotates; redacted keeps existing (400 if none, or if `base_url` changed).',
  'x-fern-sdk-group-name': ['settings', 'modelProviders'],
  'x-fern-sdk-method-name': 'create_or_update',
  request: {
    body: {
      content: { 'application/json': { schema: UpdateModelProviderRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListModelProvidersResponseSchema } },
      description: 'The saved providers',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body, or redacted API key with no stored secret to keep.',
    },
    424: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unsupported operation because the model providers are managed by external system',
    },
  },
});

export const deleteModelProviderRoute = createRoute({
  method: 'delete',
  path: '/{name}',
  tags: [OpenApiTag.MODELS],
  summary: 'Delete a model provider',
  description: 'Deletes a provider and every model it declares. Rejected while any agent still uses one of them.',
  'x-fern-sdk-group-name': ['settings', 'modelProviders'],
  'x-fern-sdk-method-name': 'delete',
  request: {
    params: ModelProviderNameParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: DeleteModelProviderResponseSchema } },
      description: 'Model provider deleted.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Model provider not found.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'One or more agents still use a model from this provider.',
    },
    424: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unsupported operation because the model providers are managed by external system',
    },
  },
});

export const deleteModelProviderModelRoute = createRoute({
  method: 'delete',
  path: '/{name}/models/{model_name}',
  tags: [OpenApiTag.MODELS],
  summary: 'Delete a model from a provider',
  description: 'Removes one model from a provider. Removing the last model removes the provider too.',
  'x-fern-sdk-group-name': ['settings', 'modelProviders'],
  'x-fern-sdk-method-name': 'delete_model',
  request: {
    params: ModelProviderModelParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: DeleteModelProviderResponseSchema } },
      description: 'Model removed.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Model provider or model not found.',
    },
    424: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Unsupported operation because the model providers are managed by external system',
    },
  },
});
