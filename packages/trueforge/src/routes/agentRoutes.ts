/**
 * Agent registry route definitions (mounted at /api/v1/agents).
 * Handlers are registered in apis/agents.ts.
 */
import { createRoute, z } from '@hono/zod-openapi';
import {
  CreateAgentRequestSchema,
  DeleteAgentResponseSchema,
  GetAgentCodeSnippetsRequestQuerySchema,
  GetAgentCodeSnippetsResponseSchema,
  GetAgentResponseSchema,
  ListAgentsResponseSchema,
  UpdateAgentRequestSchema,
} from '../schemas/agent';
import { AGENTS_PAGE_DEFAULT, AGENTS_PAGE_LIMIT } from '../schemas/common';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { TOKEN_PAGINATION } from './fernExtensions';
import { OpenApiTag } from './openapiTags';

export const AgentIdParamsSchema = z.object({
  agent_id: z.string().min(1).max(64).describe('Immutable agent identifier.'),
});

export const ListAgentsQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(AGENTS_PAGE_LIMIT)
      .optional()
      .default(AGENTS_PAGE_DEFAULT)
      .describe(`Page size. Defaults to ${String(AGENTS_PAGE_DEFAULT)}, max ${String(AGENTS_PAGE_LIMIT)}.`),
    page_token: z.string().optional().describe('Opaque token from a previous response `next_page_token`.'),
    agent_name: z.string().trim().min(1).optional().describe('Case-insensitive substring match on agent name.'),
  })
  .openapi('ListAgentsQuery');

export const listAgentsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.AGENTS],
  summary: 'List agents',
  description: 'List configured agents for the tenant, ordered by name. Optional `agent_name` filters by substring.',
  'x-fern-sdk-group-name': ['agents'],
  'x-fern-sdk-method-name': 'list',
  'x-fern-pagination': TOKEN_PAGINATION,
  'x-tfg-mcp': {
    name: 'list_agents',
    description:
      'Discover existing agents — for example to find one to inspect or update, or to check whether a ' +
      'name is already taken before creating a new agent. Supports optional filters and returns one paginated page.',
    annotations: { readOnlyHint: true },
  },
  request: {
    query: ListAgentsQuerySchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListAgentsResponseSchema } },
      description: 'Paginated matching agents.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid query parameters or page token.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'OIDC is configured and the request has no valid session cookie.',
    },
  },
});

export const createAgentRoute = createRoute({
  method: 'post',
  path: '/',
  tags: [OpenApiTag.AGENTS],
  summary: 'Create an agent',
  description:
    'Creates an agent and allocates an immutable id. Fails if `name` is already taken. Name cannot be changed later.',
  'x-fern-sdk-group-name': ['agents'],
  'x-fern-sdk-method-name': 'create',
  'x-tfg-mcp': {
    name: 'create_agent',
    description:
      'Create a named agent from a complete manifest. The name is immutable and all referenced models, ' +
      'MCP servers, skills, and sandbox environments must exist.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  request: {
    body: {
      content: { 'application/json': { schema: CreateAgentRequestSchema } },
      required: true,
    },
  },
  responses: {
    201: {
      content: { 'application/json': { schema: GetAgentResponseSchema } },
      description: 'The created agent.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body or unknown model/MCP/skill refs.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'An agent with this name already exists.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description:
        'The agent spec is valid but requires a capability this server does not provide (e.g. sandbox or skills).',
    },
  },
});

export const getAgentCodeSnippetsRoute = createRoute({
  method: 'get',
  path: '/{agent_id}/code-snippets',
  tags: [OpenApiTag.AGENTS],
  summary: 'Get agent SDK code snippets',
  description:
    'TrueForge SDK samples (TypeScript and Python, stream and non-stream) for a session and turn against this agent.',
  'x-fern-sdk-group-name': ['internal', 'agents'],
  'x-fern-sdk-method-name': 'get_code_snippets',
  'x-excluded': true,
  request: {
    params: AgentIdParamsSchema,
    query: GetAgentCodeSnippetsRequestQuerySchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetAgentCodeSnippetsResponseSchema } },
      description: 'SDK samples.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Agent not found.',
    },
  },
});

export const getAgentRoute = createRoute({
  method: 'get',
  path: '/{agent_id}',
  tags: [OpenApiTag.AGENTS],
  summary: 'Get an agent',
  description: 'Fetch a configured agent by immutable id.',
  'x-fern-sdk-group-name': ['agents'],
  'x-fern-sdk-method-name': 'get',
  'x-tfg-mcp': {
    name: 'get_agent',
    description:
      "Fetch one agent's full definition by its immutable ID, including the complete manifest. Use it to " +
      'review an agent or to get a working template before updating it.',
    annotations: { readOnlyHint: true },
  },
  request: {
    params: AgentIdParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetAgentResponseSchema } },
      description: 'The agent.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Agent not found.',
    },
  },
});

export const deleteAgentRoute = createRoute({
  method: 'delete',
  path: '/{agent_id}',
  tags: [OpenApiTag.AGENTS],
  summary: 'Delete an agent',
  description: 'Delete a configured agent by immutable id. Rejected while the agent has an active channel.',
  'x-fern-sdk-group-name': ['agents'],
  'x-fern-sdk-method-name': 'delete',
  request: {
    params: AgentIdParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: DeleteAgentResponseSchema } },
      description: 'Agent deleted.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'OIDC is configured and the request has no valid session cookie.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Agent not found.',
    },
    409: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'The agent has an active channel; pause or delete it first.',
    },
  },
});

export const putAgentRoute = createRoute({
  method: 'put',
  path: '/{agent_id}',
  tags: [OpenApiTag.AGENTS],
  summary: 'Update an agent',
  description: 'Update an existing agent by immutable id.',
  'x-fern-sdk-group-name': ['agents'],
  'x-fern-sdk-method-name': 'update',
  'x-tfg-mcp': {
    name: 'update_agent',
    description:
      "Replace an agent's description and complete manifest by immutable ID. This is a full replacement: " +
      'omitted manifest fields are removed. Call get_agent first to retrieve the current complete manifest ' +
      'and edit it as a template rather than authoring one from scratch.',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  },
  request: {
    params: AgentIdParamsSchema,
    body: {
      content: { 'application/json': { schema: UpdateAgentRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetAgentResponseSchema } },
      description: 'The saved agent.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body or unknown model/MCP/skill refs.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Agent not found.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description:
        'The agent spec is valid but requires a capability this server does not provide (e.g. sandbox or skills), ' +
        'or the agent has an active channel and the spec needs a person in the UI.',
    },
  },
});
