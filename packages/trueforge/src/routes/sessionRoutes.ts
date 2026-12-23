/**
 * Session route definitions.
 * Public DB-backed routes mount at /api/v1/sessions; internal operations mount
 * at /api/internal/sessions.
 * Handlers are registered in apis/sessions.ts.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { ListSessionArtifactsResponseSchema } from '../schemas/artifact';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { ListSessionEventsRequestQuerySchema, ListSessionEventsResponseSchema } from '../schemas/events';
import {
  CreateSessionRequestSchema,
  GetOrCreateSessionByExternalIdRequestSchema,
  GetSessionResponseSchema,
  ListSessionsRequestQuerySchema,
  ListSessionsResponseSchema,
  UpdateSessionRequestSchema,
} from '../schemas/session';
import { ListSessionGrantsResponseSchema, UpdateSessionGrantsRequestSchema } from '../schemas/sessionGrant';
import {
  CancelSessionRequestSchema,
  CancelSessionResponseSchema,
  GetAttachmentUrlsRequestQuerySchema,
  GetAttachmentUrlsResponseSchema,
  ObjectKeySegmentSchema,
} from '../schemas/turn';
import { TOKEN_PAGINATION } from './fernExtensions';
import { OpenApiTag } from './openapiTags';

export const SessionIdParamsSchema = z.object({
  session_id: z.string().min(1).max(64).describe('Session identifier.'),
});

export const createSessionRoute = createRoute({
  method: 'post',
  path: '/',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'Create a session',
  description:
    'Create a session with `agent` as either `{ name }` (named registry binding) or `{ spec: AgentSpec }` (inline). Named sessions snapshot the agent name at create and resolve the live agent on each turn. Responses use `{ type: "reference", name, id }` or `{ type: "inline", spec }`.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'create',
  request: {
    body: {
      content: { 'application/json': { schema: CreateSessionRequestSchema } },
      required: true,
    },
  },
  responses: {
    201: {
      content: { 'application/json': { schema: GetSessionResponseSchema } },
      description: 'Session created.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Named agent not found.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description:
        'The agent spec is valid but references a resource this server does not provide (e.g. model, MCP server, skill, or sandbox).',
    },
  },
});

/**
 * Idempotent get-or-create by tenant-scoped `external_id`. Internal callers
 * (schedule dispatch) use this so a retried run reuses the same session.
 */
export const getOrCreateSessionByExternalIdRoute = createRoute({
  method: 'post',
  path: '/get-or-create-by-external-id',
  tags: [OpenApiTag.INTERNAL],
  summary: 'Get or create a session by external id',
  description:
    'Idempotent get-or-create: returns the existing session for this `external_id`, or creates one. Optional `metadata` is applied only on create and ignored for an existing session.',
  'x-fern-sdk-group-name': ['internal', 'sessions'],
  'x-fern-sdk-method-name': 'get_or_create_by_external_id',
  'x-excluded': true,
  request: {
    body: {
      content: { 'application/json': { schema: GetOrCreateSessionByExternalIdRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetSessionResponseSchema } },
      description: 'Session already existed for this external id.',
    },
    201: {
      content: { 'application/json': { schema: GetSessionResponseSchema } },
      description: 'Session created.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller is not the session creator.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Named agent not found.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description:
        'The agent spec is valid but references a resource this server does not provide (e.g. model, MCP server, skill, or sandbox).',
    },
  },
});

export const getSessionRoute = createRoute({
  method: 'get',
  path: '/{session_id}',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'Get a session',
  description:
    'Fetch a session by ID. Allowed for the creator, a manager of the bound named agent, or a subject with a session access grant.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'get',
  request: {
    params: SessionIdParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetSessionResponseSchema } },
      description: 'Session data.',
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

export const deleteSessionRoute = createRoute({
  method: 'delete',
  path: '/{session_id}',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'Delete a session',
  description:
    'Delete a session and all related turns, events, and internal state. Only the session creator may delete it. Idempotent if already gone.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'delete',
  request: {
    params: SessionIdParamsSchema,
  },
  responses: {
    204: {
      description: 'Session and all related data deleted.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller is not the session creator.',
    },
  },
});

export const updateSessionRoute = createRoute({
  method: 'patch',
  path: '/{session_id}',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'Update a session',
  description:
    'Update a session: optional `title`, `metadata`, and (inline sessions only) `agent` as `{ spec: AgentSpec }`. Named sessions reject agent updates. An empty body is a valid no-op that refreshes `updated_at`. Only the session creator may update it.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'update',
  request: {
    params: SessionIdParamsSchema,
    body: {
      content: { 'application/json': { schema: UpdateSessionRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetSessionResponseSchema } },
      description: 'Session updated.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller is not the session creator.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Session not found.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description:
        'Named session rejected an agent update, or the agent spec references a resource this server does not provide (e.g. model, MCP server, skill, or sandbox).',
    },
  },
});

export const listSessionsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'List sessions',
  description: 'List the sessions (newest first by default).',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'list',
  'x-fern-pagination': TOKEN_PAGINATION,
  request: {
    query: ListSessionsRequestQuerySchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListSessionsResponseSchema } },
      description: 'Paginated sessions.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid query parameters or page token.',
    },
  },
});

export const cancelSessionRoute = createRoute({
  method: 'post',
  path: '/{session_id}/cancel',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'Cancel a running turn in a session',
  description: 'Cancel the running last turn for a session. Only the session creator may cancel.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'cancel',
  request: {
    params: SessionIdParamsSchema,
    body: {
      content: { 'application/json': { schema: CancelSessionRequestSchema } },
      required: false,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: CancelSessionResponseSchema } },
      description: 'Turn cancelled.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller is not the session creator.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Session not found.',
    },
    412: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description:
        'Requested action cannot be performed on the session because it is no longer usable, or the executor owning the running turn is unreachable.',
    },
  },
});

export const listSessionEventsRoute = createRoute({
  method: 'get',
  path: '/{session_id}/events',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'List session events',
  description:
    'List session events as `{ turn_id, event }` across the active turn branch (newest first), including persisted events from a running tip. Each turn contributes turn.created, content events (model.message, tool.call, …), and turn.done when terminal; streaming deltas are not included. Use `page_token` to paginate backward toward older events while retaining the original branch anchor. Allowed for the creator, a manager of the bound named agent, or a subject with a session access grant.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'list_events',
  'x-fern-pagination': TOKEN_PAGINATION,
  request: {
    params: SessionIdParamsSchema,
    query: ListSessionEventsRequestQuerySchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListSessionEventsResponseSchema } },
      description: 'Paginated session events.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid page token.',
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

export const listSessionArtifactsRoute = createRoute({
  method: 'get',
  path: '/{session_id}/artifacts',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'List session artifacts',
  description: 'List artifacts created or updated in this session, most recently updated first.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'list_artifacts',
  request: {
    params: SessionIdParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListSessionArtifactsResponseSchema } },
      description: 'Artifacts of the session.',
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

export const getAttachmentUrlsRoute = createRoute({
  method: 'get',
  path: '/{session_id}/attachments/content',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'Get attachment download URLs',
  description:
    'Get short-lived download URLs for attachments in a readable session. Ids are not checked for existence; the URL of a missing attachment returns 404.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'get_attachment_urls',
  request: {
    params: SessionIdParamsSchema.extend({ session_id: ObjectKeySegmentSchema.describe('Session identifier.') }),
    query: GetAttachmentUrlsRequestQuerySchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: GetAttachmentUrlsResponseSchema } },
      description: 'Download URLs keyed by attachment id.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Session or attachment identifiers are invalid.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Caller cannot read this session.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Session not found, or no object store is configured.',
    },
  },
});

export const listSessionGrantsRoute = createRoute({
  method: 'get',
  path: '/{session_id}/grants',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'List session grants',
  description: 'List the subjects this session is shared with.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'list_grants',
  request: {
    params: SessionIdParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListSessionGrantsResponseSchema } },
      description: 'Subjects the session is shared with.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'User does not have permission.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Session not found.',
    },
  },
});

export const updateSessionGrantsRoute = createRoute({
  method: 'post',
  path: '/{session_id}/grants',
  tags: [OpenApiTag.AGENT_SESSIONS],
  summary: 'Update session grants',
  description:
    'Share this session with subjects and remove access for others in one atomic request. Subjects get read access to the session, its turns and its events. A `tenant` subject, whose `subject_id` must be your tenant ID, shares with everyone in the tenant. Granting an existing subject or revoking one without access is a no-op. Returns every subject the session is shared with.',
  'x-fern-sdk-group-name': ['sessions'],
  'x-fern-sdk-method-name': 'update_grants',
  request: {
    params: SessionIdParamsSchema,
    body: {
      content: { 'application/json': { schema: UpdateSessionGrantsRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ListSessionGrantsResponseSchema } },
      description: 'Subjects the session is shared with after the change.',
    },
    400: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Invalid request body.',
    },
    403: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'User does not have permission.',
    },
    404: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'Session not found.',
    },
    422: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'A subject to grant is unknown or is the session creator, or a subject is both granted and revoked.',
    },
  },
});
