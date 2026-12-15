/**
 * Trigger route definitions (mounted at /api/v1/triggers).
 * Handlers are registered in apis/triggers.ts.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { NameSchema, PAGE_LIMIT } from '../schemas/common';
import { RequestErrorResponseSchema } from '../schemas/errors';
import {
  CreateTriggerRequestSchema,
  DeleteTriggerResponseSchema,
  GetTriggerResponseSchema,
  ListTriggersResponseSchema,
  UpdateTriggerRequestSchema,
} from '../schemas/trigger';
import { TOKEN_PAGINATION } from './fernExtensions';
import { OpenApiTag } from './openapiTags';

export const TriggerIdParamsSchema = z.object({
  trigger_id: z.string().min(1).max(64).describe('Immutable trigger identifier.'),
});

export const ListTriggersQuerySchema = z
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
      param: { description: 'Only triggers bound to this agent. Required for non-admins.' },
    }),
  })
  .openapi('ListTriggersQuery');

const unauthorized = {
  content: { 'application/json': { schema: RequestErrorResponseSchema } },
  description: 'Unauthenticated.',
};

const forbidden = {
  content: { 'application/json': { schema: RequestErrorResponseSchema } },
  description: 'Only tenant admins can manage triggers.',
};

export const listTriggersRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.TRIGGERS],
  summary: 'List triggers',
  description:
    'List triggers, newest first. Admins may list the whole tenant; others must filter by an agent they can read.',
  'x-fern-sdk-group-name': ['triggers'],
  'x-fern-sdk-method-name': 'list',
  'x-fern-pagination': TOKEN_PAGINATION,
  request: { query: ListTriggersQuerySchema },
  responses: {
    200: {
      content: { 'application/json': { schema: ListTriggersResponseSchema } },
      description: 'Paginated matching triggers. Secrets are redacted.',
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

export const getTriggerRoute = createRoute({
  method: 'get',
  path: '/{trigger_id}',
  tags: [OpenApiTag.TRIGGERS],
  summary: 'Get a trigger',
  description: 'A single trigger. Secrets are redacted.',
  'x-fern-sdk-group-name': ['triggers'],
  'x-fern-sdk-method-name': 'get',
  request: { params: TriggerIdParamsSchema },
  responses: {
    200: {
      content: { 'application/json': { schema: GetTriggerResponseSchema } },
      description: 'The trigger.',
    },
    401: unauthorized,
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Not found.',
    },
  },
});

export const createTriggerRoute = createRoute({
  method: 'post',
  path: '/',
  tags: [OpenApiTag.TRIGGERS],
  summary: 'Create a trigger',
  description:
    'Bind a Slack app to an agent. The bot token is checked with Slack. The agent must have generative UI, ' +
    'ask-user questions and tool approvals turned off.',
  'x-fern-sdk-group-name': ['triggers'],
  'x-fern-sdk-method-name': 'create',
  request: {
    body: { content: { 'application/json': { schema: CreateTriggerRequestSchema } }, required: true },
  },
  responses: {
    201: {
      content: { 'application/json': { schema: GetTriggerResponseSchema } },
      description: 'The created trigger.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid body, a redacted secret on create, or a bot token Slack rejects.',
    },
    401: unauthorized,
    403: forbidden,
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Agent not found.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Name taken for this agent, or the Slack app already backs a trigger.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'The agent cannot run from a channel.',
    },
  },
});

export const updateTriggerRoute = createRoute({
  method: 'put',
  path: '/{trigger_id}',
  tags: [OpenApiTag.TRIGGERS],
  summary: 'Update a trigger',
  description:
    'Replace the agent binding, name and manifest. A redacted secret keeps the stored value; a new bot token is checked with Slack.',
  'x-fern-sdk-group-name': ['triggers'],
  'x-fern-sdk-method-name': 'update',
  request: {
    params: TriggerIdParamsSchema,
    body: { content: { 'application/json': { schema: UpdateTriggerRequestSchema } }, required: true },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetTriggerResponseSchema } },
      description: 'The updated trigger.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid body or a bot token Slack rejects.',
    },
    401: unauthorized,
    403: forbidden,
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Trigger or agent not found.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Name taken, Slack app already used, or the trigger changed concurrently.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'The agent cannot run from a channel.',
    },
  },
});

export const deleteTriggerRoute = createRoute({
  method: 'delete',
  path: '/{trigger_id}',
  tags: [OpenApiTag.TRIGGERS],
  summary: 'Delete a trigger',
  description: 'Delete a trigger. Its Slack app stops reaching the agent.',
  'x-fern-sdk-group-name': ['triggers'],
  'x-fern-sdk-method-name': 'delete',
  request: { params: TriggerIdParamsSchema },
  responses: {
    200: {
      content: { 'application/json': { schema: DeleteTriggerResponseSchema } },
      description: 'Trigger deleted.',
    },
    401: unauthorized,
    403: forbidden,
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Not found.',
    },
  },
});
