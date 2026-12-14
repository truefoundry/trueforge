/**
 * Channel route definitions (mounted at /api/v1/channels).
 * Handlers are registered in apis/channels.ts.
 */
import { createRoute, z } from '@hono/zod-openapi';
import {
  CreateChannelRequestSchema,
  DeleteChannelResponseSchema,
  GetChannelResponseSchema,
  ListChannelsResponseSchema,
  UpdateChannelRequestSchema,
} from '../schemas/channel';
import { NameSchema, PAGE_LIMIT } from '../schemas/common';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { TOKEN_PAGINATION } from './fernExtensions';
import { OpenApiTag } from './openapiTags';

export const ChannelIdParamsSchema = z.object({
  channel_id: z.string().min(1).max(64).describe('Immutable channel identifier.'),
});

export const ListChannelsQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGE_LIMIT)
      .optional()
      .default(PAGE_LIMIT)
      .describe(`Page size. Defaults to ${String(PAGE_LIMIT)}`),
    page_token: z.string().optional().describe('Opaque token from a previous response `next_page_token`.'),
    agent_name: NameSchema.optional().openapi({
      param: { description: 'Only channels connected to this agent.' },
    }),
  })
  .openapi('ListChannelsQuery');

const unauthorized = {
  content: { 'application/json': { schema: RequestErrorResponseSchema } },
  description: 'Unauthenticated.',
};

const forbidden = {
  content: { 'application/json': { schema: RequestErrorResponseSchema } },
  description: 'Admin access required.',
};

export const listChannelsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.CHANNELS],
  summary: 'List channels',
  description: 'List channels, newest first.',
  'x-fern-sdk-group-name': ['channels'],
  'x-fern-sdk-method-name': 'list',
  'x-fern-pagination': TOKEN_PAGINATION,
  request: { query: ListChannelsQuerySchema },
  responses: {
    200: {
      content: { 'application/json': { schema: ListChannelsResponseSchema } },
      description: 'Paginated matching channels. Secrets are redacted.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid query parameters or page token.',
    },
    401: unauthorized,
    403: forbidden,
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Agent not found.',
    },
  },
});

export const getChannelRoute = createRoute({
  method: 'get',
  path: '/{channel_id}',
  tags: [OpenApiTag.CHANNELS],
  summary: 'Get a channel',
  description: 'A single channel. Secrets are redacted.',
  'x-fern-sdk-group-name': ['channels'],
  'x-fern-sdk-method-name': 'get',
  request: { params: ChannelIdParamsSchema },
  responses: {
    200: {
      content: { 'application/json': { schema: GetChannelResponseSchema } },
      description: 'The channel.',
    },
    401: unauthorized,
    403: forbidden,
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Not found.',
    },
  },
});

export const createChannelRoute = createRoute({
  method: 'post',
  path: '/',
  tags: [OpenApiTag.CHANNELS],
  summary: 'Create a channel',
  description:
    'Connect an external messaging app to an agent, at most one per channel type. The agent must be able to ' +
    'run without a person answering it.',
  'x-fern-sdk-group-name': ['channels'],
  'x-fern-sdk-method-name': 'create',
  request: {
    body: { content: { 'application/json': { schema: CreateChannelRequestSchema } }, required: true },
  },
  responses: {
    201: {
      content: { 'application/json': { schema: GetChannelResponseSchema } },
      description: 'The created channel.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid body, or a redacted secret on create.',
    },
    401: unauthorized,
    403: forbidden,
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Agent not found.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description:
        'The agent already has a channel of this type, the name is taken for this agent, or the app already backs a channel.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'The agent cannot run from a channel.',
    },
  },
});

export const updateChannelRoute = createRoute({
  method: 'put',
  path: '/{channel_id}',
  tags: [OpenApiTag.CHANNELS],
  summary: 'Update a channel',
  description: 'Replace the name and manifest; the agent is fixed at create. A redacted secret keeps the stored value.',
  'x-fern-sdk-group-name': ['channels'],
  'x-fern-sdk-method-name': 'update',
  request: {
    params: ChannelIdParamsSchema,
    body: { content: { 'application/json': { schema: UpdateChannelRequestSchema } }, required: true },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetChannelResponseSchema } },
      description: 'The updated channel.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid body, or a redacted secret with no stored value to keep.',
    },
    401: unauthorized,
    403: forbidden,
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Channel not found.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Name taken for this agent, or the app already backs a channel.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: "The agent cannot run from a channel. Pause the channel, or change the agent's settings.",
    },
  },
});

export const deleteChannelRoute = createRoute({
  method: 'delete',
  path: '/{channel_id}',
  tags: [OpenApiTag.CHANNELS],
  summary: 'Delete a channel',
  description: 'Delete a channel. Its app stops reaching the agent.',
  'x-fern-sdk-group-name': ['channels'],
  'x-fern-sdk-method-name': 'delete',
  request: { params: ChannelIdParamsSchema },
  responses: {
    200: {
      content: { 'application/json': { schema: DeleteChannelResponseSchema } },
      description: 'Channel deleted.',
    },
    401: unauthorized,
    403: forbidden,
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Not found.',
    },
  },
});
