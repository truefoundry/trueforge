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
import { NameSchema, PAGE_LIMIT, parseCommaSeparatedQuery } from '../schemas/common';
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
    // comma-separated string -> array of names
    agent_names: z
      .string()
      .openapi({ type: 'string', description: 'Agents whose channels to list (comma-separated names).' })
      .transform(value => parseCommaSeparatedQuery(value))
      .pipe(z.array(NameSchema).min(1)),
  })
  .openapi('ListChannelsQuery');

const unauthorized = {
  content: { 'application/json': { schema: RequestErrorResponseSchema } },
  description: 'Unauthenticated.',
};

const agentNotFound = {
  content: { 'application/json': { schema: RequestErrorResponseSchema } },
  description: 'Agent not found, or you cannot manage it.',
};

const channelNotFound = {
  content: { 'application/json': { schema: RequestErrorResponseSchema } },
  description: 'Channel not found, or you cannot manage its agent.',
};

const slackUnavailable = {
  content: { 'application/json': { schema: RequestErrorResponseSchema } },
  description: 'Slack could not check the credentials right now; retry.',
};

export const listChannelsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.CHANNELS],
  summary: 'List channels',
  description:
    'List the channels of the given agents that the caller created or whose agent they manage, newest first.',
  'x-fern-sdk-group-name': ['channels'],
  'x-fern-sdk-method-name': 'list',
  'x-fern-pagination': TOKEN_PAGINATION,
  request: { query: ListChannelsQuerySchema },
  responses: {
    200: {
      content: { 'application/json': { schema: ListChannelsResponseSchema } },
      description: 'Paginated matching channels. Secret values are redacted.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid query parameters or page token.',
    },
    401: unauthorized,
  },
});

export const getChannelRoute = createRoute({
  method: 'get',
  path: '/{channel_id}',
  tags: [OpenApiTag.CHANNELS],
  summary: 'Get a channel',
  description: 'A single channel. Secret values are redacted.',
  'x-fern-sdk-group-name': ['channels'],
  'x-fern-sdk-method-name': 'get',
  request: { params: ChannelIdParamsSchema },
  responses: {
    200: {
      content: { 'application/json': { schema: GetChannelResponseSchema } },
      description: 'The channel.',
    },
    401: unauthorized,
    404: channelNotFound,
  },
});

export const createChannelRoute = createRoute({
  method: 'post',
  path: '/',
  tags: [OpenApiTag.CHANNELS],
  summary: 'Create a channel',
  description:
    "Connect an external messaging app to an agent, at most one per channel type. The app's credentials are " +
    'checked before saving.',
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
      description:
        'Invalid body, a redacted secret on create, a secret you cannot use, or credentials the app rejects.',
    },
    401: unauthorized,
    404: agentNotFound,
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'The agent already has a channel of this type, or the app already backs a channel.',
    },
    502: slackUnavailable,
  },
});

export const updateChannelRoute = createRoute({
  method: 'put',
  path: '/{channel_id}',
  tags: [OpenApiTag.CHANNELS],
  summary: 'Update a channel',
  description:
    'Replace the status and manifest; the agent is fixed at create. A redacted secret keeps the stored value, and ' +
    'changed credentials are checked again.',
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
      description:
        'Invalid body, a redacted secret with no stored value to keep, a secret you cannot use, or credentials the app rejects.',
    },
    401: unauthorized,
    404: channelNotFound,
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'The app already backs another channel, or the channel changed while saving.',
    },
    502: slackUnavailable,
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
    404: channelNotFound,
  },
});
