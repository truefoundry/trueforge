/**
 * Channels API (mounted at /api/v1/channels behind admin auth).
 */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { InvalidPageTokenError } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createdBySubjectFromRequestContext, type ResolveRequestContext } from '../auth/identity';
import { channelAgentRejection } from '../channels/agentValidation';
import type { IAgentStore } from '../db/agentStore';
import {
  ChannelAgentNotFoundError,
  ChannelAgentTypeConflictError,
  ChannelExternalRefConflictError,
  ChannelNameConflictError,
  type ChannelRecord,
  type IChannelStore,
} from '../db/channelStore';
import type { WithTransaction } from '../db/transaction';
import {
  createChannelRoute,
  deleteChannelRoute,
  getChannelRoute,
  listChannelsRoute,
  updateChannelRoute,
} from '../routes/channelRoutes';
import type { Channel, ChannelManifest } from '../schemas/channel';
import {
  isRedactedSecretValue,
  MissingStoredSecretError,
  resolveStoredSecretValue,
  toRedactedSecretValue,
} from '../utils/secretRedaction';

export interface ChannelsRouterDeps<TTransaction> {
  channelStore: IChannelStore<TTransaction>;
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
}

const MISSING_SLACK_SECRETS = 'Slack signing secret and bot token are required';

/** Thrown inside the update transaction so it rolls back when the agent cannot back an active channel. */
class ChannelAgentRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChannelAgentRejectedError';
  }
}

function toWireChannel(record: ChannelRecord): Channel {
  return {
    id: record.id,
    agent_name: record.agent_name,
    name: record.name,
    manifest: {
      ...record.manifest,
      signing_secret: toRedactedSecretValue(record.manifest.signing_secret),
      bot_token: toRedactedSecretValue(record.manifest.bot_token),
    },
    created_by_subject: record.created_by_subject,
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
}

export function createChannelsRouter<TTransaction>(deps: ChannelsRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listChannelsRoute> = async c => {
    const { agent_name: agentName, limit, page_token: pageToken } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    let agentId: string | undefined;
    if (agentName !== undefined) {
      const agent = await deps.resolveAgentStore(c).getAgent({ tenant_id: requestContext.tenant_id, name: agentName });
      if (agent === undefined) {
        return c.json({ error: { message: `Agent not found: ${agentName}` } }, 404);
      }
      agentId = agent.id;
    }
    try {
      const { data, pagination } = await deps.channelStore.listChannels({
        tenant_id: requestContext.tenant_id,
        agent_id: agentId,
        limit,
        page_token: pageToken,
      });
      return c.json({ data: data.map(toWireChannel), pagination }, 200);
    } catch (error) {
      if (error instanceof InvalidPageTokenError) {
        throw new HTTPException(400, { message: error.message, cause: error });
      }
      throw error;
    }
  };

  const getHandler: RouteHandler<typeof getChannelRoute> = async c => {
    const { channel_id: channelId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const record = await deps.channelStore.getChannel({ tenant_id: requestContext.tenant_id, id: channelId });
    if (record === undefined) {
      return c.json({ error: { message: `Channel not found: ${channelId}` } }, 404);
    }
    return c.json({ data: toWireChannel(record) }, 200);
  };

  const createHandler: RouteHandler<typeof createChannelRoute> = async c => {
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const agent = await deps
      .resolveAgentStore(c)
      .getAgent({ tenant_id: requestContext.tenant_id, name: body.agent_name });
    if (agent === undefined) {
      return c.json({ error: { message: `Agent not found: ${body.agent_name}` } }, 404);
    }
    const rejection = channelAgentRejection({ agentName: agent.name, spec: agent.manifest });
    if (rejection !== undefined) {
      return c.json({ error: { message: rejection } }, 422);
    }
    if (isRedactedSecretValue(body.manifest.signing_secret) || isRedactedSecretValue(body.manifest.bot_token)) {
      return c.json({ error: { message: MISSING_SLACK_SECRETS } }, 400);
    }
    try {
      const record = await deps.withTransaction(transaction =>
        deps.channelStore.createChannel(
          {
            tenant_id: requestContext.tenant_id,
            agent_id: agent.id,
            agent_name: agent.name,
            name: body.name,
            manifest: body.manifest,
            created_by_subject: createdBySubjectFromRequestContext(requestContext),
          },
          transaction,
        ),
      );
      return c.json({ data: toWireChannel(record) }, 201);
    } catch (error) {
      if (error instanceof ChannelAgentNotFoundError) {
        return c.json({ error: { message: `Agent not found: ${body.agent_name}` } }, 404);
      }
      if (
        error instanceof ChannelAgentTypeConflictError ||
        error instanceof ChannelNameConflictError ||
        error instanceof ChannelExternalRefConflictError
      ) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const updateHandler: RouteHandler<typeof updateChannelRoute> = async c => {
    const { channel_id: channelId } = c.req.valid('param');
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const key = { tenant_id: requestContext.tenant_id, id: channelId };
    try {
      const record = await deps.withTransaction(async transaction => {
        const existing = await deps.channelStore.getChannelForUpdate(key, transaction);
        if (existing === undefined) {
          return undefined;
        }
        const manifest: ChannelManifest = {
          ...body.manifest,
          signing_secret: resolveStoredSecretValue({
            incoming: body.manifest.signing_secret,
            existing: existing.manifest.signing_secret,
          }),
          bot_token: resolveStoredSecretValue({
            incoming: body.manifest.bot_token,
            existing: existing.manifest.bot_token,
          }),
        };
        if (manifest.status === 'active') {
          const agent = await deps
            .resolveAgentStore(c)
            .getAgent({ tenant_id: requestContext.tenant_id, id: existing.agent_id }, transaction);
          const rejection =
            agent === undefined ? undefined : channelAgentRejection({ agentName: agent.name, spec: agent.manifest });
          if (rejection !== undefined) {
            throw new ChannelAgentRejectedError(rejection);
          }
        }
        return await deps.channelStore.updateChannel({ ...key, name: body.name, manifest }, transaction);
      });
      if (record === undefined) {
        return c.json({ error: { message: `Channel not found: ${channelId}` } }, 404);
      }
      return c.json({ data: toWireChannel(record) }, 200);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        return c.json({ error: { message: MISSING_SLACK_SECRETS } }, 400);
      }
      if (error instanceof ChannelAgentRejectedError) {
        return c.json({ error: { message: error.message } }, 422);
      }
      if (
        error instanceof ChannelAgentTypeConflictError ||
        error instanceof ChannelNameConflictError ||
        error instanceof ChannelExternalRefConflictError
      ) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const deleteHandler: RouteHandler<typeof deleteChannelRoute> = async c => {
    const { channel_id: channelId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const deleted = await deps.withTransaction(transaction =>
      deps.channelStore.deleteChannel({ tenant_id: requestContext.tenant_id, id: channelId }, transaction),
    );
    if (!deleted) {
      return c.json({ error: { message: `Channel not found: ${channelId}` } }, 404);
    }
    return c.json({}, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listChannelsRoute, listHandler);
  router.openapi(createChannelRoute, createHandler);
  router.openapi(getChannelRoute, getHandler);
  router.openapi(updateChannelRoute, updateHandler);
  router.openapi(deleteChannelRoute, deleteHandler);
  return router;
}
