/**
 * DB-backed agent registry API (mounted at /api/v1/agents).
 */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { InvalidPageTokenError } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Authorizer } from '../auth/authorizer';
import { createdBySubjectFromRequestContext, type ResolveRequestContext } from '../auth/identity';
import { channelAgentRejection } from '../channels/agentValidation';
import configuration from '../config';
import {
  AgentExternalIdConflictError,
  AgentNameConflictError,
  type AgentRecord,
  type IAgentStore,
} from '../db/agentStore';
import type { IChannelStore } from '../db/channelStore';
import type { IConfigurationStore } from '../db/configurationStore';
import type { IMcpServerStore } from '../db/mcpServerStore';
import type { IMemoryProviderStore } from '../db/memoryProviderStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { ISandboxEnvironmentStore } from '../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore } from '../db/sandboxProviderStore';
import type { WithTransaction } from '../db/transaction';
import type { IWebSearchProviderStore } from '../db/webSearchProviderStore';
import {
  createAgentRoute,
  deleteAgentRoute,
  getAgentCodeSnippetsRoute,
  getAgentRoute,
  listAgentsRoute,
  putAgentRoute,
} from '../routes/agentRoutes';
import type { ResolveModelRouting } from '../runtime/modelRouting';
import { validateAgentSpec } from '../runtime/sessionResources';
import { type Agent, type CreateAgentRequest } from '../schemas/agent';
import { agentIfAccessible, listAccessibleAgents } from './agentAccess';
import { buildAgentCodeSnippets } from './agentCodeSnippets';
import type { ResolveSkillStore } from './skills';

export interface AgentsRouterDeps<TTransaction> {
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  resolveModelProviderStore: (c: Context) => IModelProviderStore<TTransaction>;
  resolveMcpServerStore: (c: Context) => IMcpServerStore<TTransaction>;
  resolveSkillStore: ResolveSkillStore<TTransaction>;
  sandboxProviderStore: ISandboxProviderStore<TTransaction>;
  sandboxEnvironmentStore: ISandboxEnvironmentStore<TTransaction>;
  webSearchProviderStore: IWebSearchProviderStore<TTransaction>;
  memoryProviderStore: IMemoryProviderStore<TTransaction>;
  configurationStore: IConfigurationStore;
  resolveModelRouting: ResolveModelRouting;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
  authorizer: Authorizer;
  channelStore: IChannelStore<TTransaction>;
}

/** Thrown inside the delete transaction so it rolls back without deleting. */
class AgentHasActiveChannelsError extends Error {
  constructor({ names }: { names: string[] }) {
    super(`Agent has active channels (${names.join(', ')}); pause or delete them first`);
    this.name = 'AgentHasActiveChannelsError';
  }
}

/** Wire view: identity columns plus nested manifest. */
function toWireAgent(record: AgentRecord): Agent {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    manifest: record.manifest,
    created_by_subject: record.created_by_subject,
  };
}

export function createAgentsRouter<TTransaction>(deps: AgentsRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listAgentsRoute> = async c => {
    const { limit, page_token: pageToken, agent_name: agentName } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    try {
      const { data, pagination } = await listAccessibleAgents({
        store: deps.resolveAgentStore(c),
        context: requestContext,
        authorizer: deps.authorizer,
        action: 'read',
        agent_name: agentName,
        limit,
        page_token: pageToken,
      });
      return c.json({ data: data.map(toWireAgent), pagination }, 200);
    } catch (error) {
      if (error instanceof InvalidPageTokenError) {
        throw new HTTPException(400, { message: error.message, cause: error });
      }
      throw error;
    }
  };

  const createHandler: RouteHandler<typeof createAgentRoute> = async c => {
    const body: CreateAgentRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const { permissions: tenantPermissions } = await deps.authorizer.getPermissions({
      resourceType: 'tenant',
      requestContext,
      resourceIds: [],
    });
    if (!tenantPermissions['agent']?.includes('CREATE')) {
      throw new HTTPException(403, { message: 'You do not have permission to create agents.' });
    }
    await validateAgentSpec({
      spec: body.manifest,
      modelProviderStore: deps.resolveModelProviderStore(c),
      mcpServerStore: deps.resolveMcpServerStore(c),
      skillStore: deps.resolveSkillStore(c),
      sandboxProviderStore: deps.sandboxProviderStore,
      sandboxEnvironmentStore: deps.sandboxEnvironmentStore,
      webSearchProviderStore: deps.webSearchProviderStore,
      memoryProviderStore: deps.memoryProviderStore,
      configurationStore: deps.configurationStore,
      tenant_id: requestContext.tenant_id,
      created_by_subject_id: requestContext.subject.id,
      previousSpec: undefined,
      agentId: undefined,
      resolveModelRouting: deps.resolveModelRouting,
    });
    try {
      const record = await deps.resolveAgentStore(c).createAgent({
        tenant_id: requestContext.tenant_id,
        name: body.name,
        description: body.description,
        manifest: body.manifest,
        external_id: null,
        created_by_subject: createdBySubjectFromRequestContext(requestContext),
      });
      return c.json({ data: toWireAgent(record) }, 201);
    } catch (error) {
      if (error instanceof AgentNameConflictError || error instanceof AgentExternalIdConflictError) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const getHandler: RouteHandler<typeof getAgentRoute> = async c => {
    const { agent_id: agentId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const record = await agentIfAccessible({
      authorizer: deps.authorizer,
      context: requestContext,
      action: 'read',
      agent: await deps.resolveAgentStore(c).getAgent({ tenant_id: requestContext.tenant_id, id: agentId }),
    });
    if (record === undefined) {
      return c.json({ error: { message: `Agent not found: ${agentId}` } }, 404);
    }
    return c.json({ data: toWireAgent(record) }, 200);
  };

  const getCodeSnippetsHandler: RouteHandler<typeof getAgentCodeSnippetsRoute> = async c => {
    const { agent_id: agentId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const record = await agentIfAccessible({
      authorizer: deps.authorizer,
      context: requestContext,
      action: 'read',
      agent: await deps.resolveAgentStore(c).getAgent({ tenant_id: requestContext.tenant_id, id: agentId }),
    });
    if (record === undefined) {
      return c.json({ error: { message: `Agent not found: ${agentId}` } }, 404);
    }
    // Prefer FE-supplied public URL (avoids in-cluster Host). Else request origin + PUBLIC_BASE_URL path.
    // e.g. origin https://sample.com + PUBLIC_BASE_URL https://example.com/trueforge
    //   → https://sample.com/trueforge
    const requestedBaseUrl = c.req.valid('query').base_url;
    const origin = new URL(c.req.url).origin;
    let baseUrl = origin;
    if (requestedBaseUrl) {
      baseUrl = requestedBaseUrl;
    } else if (configuration.PUBLIC_BASE_URL) {
      baseUrl = new URL(new URL(configuration.PUBLIC_BASE_URL).pathname, origin).href;
    }
    return c.json(
      {
        data: buildAgentCodeSnippets({
          agentName: record.name,
          baseUrl,
        }),
      },
      200,
    );
  };

  const deleteHandler: RouteHandler<typeof deleteAgentRoute> = async c => {
    const { agent_id: agentId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const existing = await agentIfAccessible({
      authorizer: deps.authorizer,
      context: requestContext,
      action: 'delete',
      agent: await deps.resolveAgentStore(c).getAgent({ tenant_id: requestContext.tenant_id, id: agentId }),
    });
    if (existing === undefined) {
      return c.json({ error: { message: `Agent not found: ${agentId}` } }, 404);
    }
    const key = { tenant_id: requestContext.tenant_id, id: agentId };
    try {
      await deps.withTransaction(async transaction => {
        const agentStore = deps.resolveAgentStore(c);
        // Locks come first so a channel created or re-activated meanwhile waits for this delete.
        await agentStore.getAgentForUpdate(key, transaction);
        const channels = await deps.channelStore.listAgentChannelsForUpdate(
          { tenant_id: requestContext.tenant_id, agent_id: agentId },
          transaction,
        );
        // Deleting would silently take a live bot offline; paused channels cascade with the agent.
        const active = channels.filter(channel => channel.status === 'active');
        if (active.length > 0) {
          throw new AgentHasActiveChannelsError({ names: active.map(channel => channel.name) });
        }
        await agentStore.deleteAgent(key, transaction);
      });
    } catch (error) {
      if (error instanceof AgentHasActiveChannelsError) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
    return c.json({}, 200);
  };

  const putHandler: RouteHandler<typeof putAgentRoute> = async c => {
    const { agent_id: agentId } = c.req.valid('param');
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const existing = await agentIfAccessible({
      authorizer: deps.authorizer,
      context: requestContext,
      action: 'manage',
      agent: await deps.resolveAgentStore(c).getAgent({ tenant_id: requestContext.tenant_id, id: agentId }),
    });
    if (existing === undefined) {
      return c.json({ error: { message: `Agent not found: ${agentId}` } }, 404);
    }
    await validateAgentSpec({
      spec: body.manifest,
      modelProviderStore: deps.resolveModelProviderStore(c),
      mcpServerStore: deps.resolveMcpServerStore(c),
      skillStore: deps.resolveSkillStore(c),
      sandboxProviderStore: deps.sandboxProviderStore,
      sandboxEnvironmentStore: deps.sandboxEnvironmentStore,
      webSearchProviderStore: deps.webSearchProviderStore,
      memoryProviderStore: deps.memoryProviderStore,
      configurationStore: deps.configurationStore,
      tenant_id: requestContext.tenant_id,
      created_by_subject_id: requestContext.subject.id,
      previousSpec: undefined,
      agentId: undefined,
      resolveModelRouting: deps.resolveModelRouting,
    });
    const channels = await deps.channelStore.listAgentChannels({
      tenant_id: requestContext.tenant_id,
      agent_id: agentId,
    });
    if (channels.some(channel => channel.status === 'active')) {
      const rejection = channelAgentRejection({ agentName: existing.name, spec: body.manifest });
      if (rejection !== undefined) {
        return c.json({ error: { message: rejection } }, 422);
      }
    }
    const record = await deps.resolveAgentStore(c).updateAgent({
      tenant_id: requestContext.tenant_id,
      id: agentId,
      ...(body.description === undefined ? {} : { description: body.description }),
      manifest: body.manifest,
    });
    if (record === undefined) {
      return c.json({ error: { message: `Agent not found: ${agentId}` } }, 404);
    }
    return c.json({ data: toWireAgent(record) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listAgentsRoute, listHandler);
  router.openapi(createAgentRoute, createHandler);
  router.openapi(getAgentCodeSnippetsRoute, getCodeSnippetsHandler);
  router.openapi(getAgentRoute, getHandler);
  router.openapi(deleteAgentRoute, deleteHandler);
  router.openapi(putAgentRoute, putHandler);
  return router;
}
