/**
 * Channels API (mounted at /api/v1/channels behind admin auth).
 */
import { SlackApiError } from '@chat-adapter/slack/api';
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { InvalidPageTokenError } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createdBySubjectFromRequestContext, type ResolveRequestContext } from '../auth/identity';
import { channelAgentViolations } from '../channels/agentValidation';
import type { SlackBotIdentity, VerifySlackBotToken } from '../channels/slack/slackApi';
import type { IAgentStore } from '../db/agentStore';
import {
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
import type { Channel, ChannelManifest, StoredChannelManifest } from '../schemas/channel';
import {
  isRedactedSecretValue,
  MissingStoredSecretError,
  resolveStoredSecretValue,
  toRedactedSecretValue,
} from '../utils/secretRedaction';

export interface ChannelsRouterDeps<TTransaction> {
  channelStore: IChannelStore<TTransaction>;
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  verifySlackBotToken: VerifySlackBotToken;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
}

const MISSING_SLACK_SECRETS = 'Slack signing secret and bot token are required';

/** Thrown inside the update transaction when the row moved after it was read. */
class ChannelChangedError extends Error {
  constructor() {
    super('Channel changed concurrently; retry');
    this.name = 'ChannelChangedError';
  }
}

/** Only client-set fields leave the server; secrets are redacted and the bot identity stays internal. */
function toWireManifest(manifest: StoredChannelManifest): ChannelManifest {
  return {
    type: manifest.type,
    app_id: manifest.app_id,
    signing_secret: toRedactedSecretValue(manifest.signing_secret),
    bot_token: toRedactedSecretValue(manifest.bot_token),
    status: manifest.status,
  };
}

function toWireChannel(record: ChannelRecord): Channel {
  return {
    id: record.id,
    agent_name: record.agent_name,
    name: record.name,
    manifest: toWireManifest(record.manifest),
    created_by_subject: record.created_by_subject,
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
}

export function createChannelsRouter<TTransaction>(deps: ChannelsRouterDeps<TTransaction>) {
  /** Asks Slack who the token belongs to and checks it is the app the manifest names. */
  async function resolveBotIdentity(manifest: ChannelManifest): Promise<SlackBotIdentity> {
    let identity: SlackBotIdentity;
    try {
      identity = await deps.verifySlackBotToken(manifest.bot_token);
    } catch (error) {
      if (error instanceof SlackApiError) {
        const reason = error.response?.error ?? error.message;
        throw new HTTPException(400, { message: `Slack rejected the bot token: ${reason}`, cause: error });
      }
      throw error;
    }
    if (identity.app_id !== manifest.app_id) {
      throw new HTTPException(400, {
        message: `The bot token belongs to Slack app ${identity.app_id}, not ${manifest.app_id}`,
      });
    }
    return identity;
  }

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
        status: undefined,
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
    const violations = channelAgentViolations(agent.manifest);
    if (violations.length > 0) {
      return c.json(
        { error: { message: `Agent "${agent.name}" cannot run from a channel: ${violations.join(' ')}` } },
        422,
      );
    }
    if (isRedactedSecretValue(body.manifest.signing_secret) || isRedactedSecretValue(body.manifest.bot_token)) {
      return c.json({ error: { message: MISSING_SLACK_SECRETS } }, 400);
    }
    const identity = await resolveBotIdentity(body.manifest);
    const manifest: StoredChannelManifest = {
      ...body.manifest,
      bot_user_id: identity.bot_user_id,
      team_id: identity.team_id,
    };
    try {
      const record = await deps.withTransaction(transaction =>
        deps.channelStore.createChannel(
          {
            tenant_id: requestContext.tenant_id,
            agent_id: agent.id,
            agent_name: agent.name,
            name: body.name,
            manifest,
            created_by_subject: createdBySubjectFromRequestContext(requestContext),
          },
          transaction,
        ),
      );
      return c.json({ data: toWireChannel(record) }, 201);
    } catch (error) {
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
    const existing = await deps.channelStore.getChannel(key);
    if (existing === undefined) {
      return c.json({ error: { message: `Channel not found: ${channelId}` } }, 404);
    }

    let incoming: ChannelManifest;
    try {
      incoming = {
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
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        throw new HTTPException(400, { message: MISSING_SLACK_SECRETS, cause: error });
      }
      throw error;
    }
    // Slack is only asked again when the token or app changes; this call stays outside the transaction.
    const identity =
      incoming.bot_token === existing.manifest.bot_token && incoming.app_id === existing.manifest.app_id
        ? { bot_user_id: existing.manifest.bot_user_id, team_id: existing.manifest.team_id }
        : await resolveBotIdentity(incoming);
    const manifest: StoredChannelManifest = {
      ...incoming,
      bot_user_id: identity.bot_user_id,
      team_id: identity.team_id,
    };

    try {
      const record = await deps.withTransaction(async transaction => {
        const locked = await deps.channelStore.getChannelForUpdate(key, transaction);
        if (locked === undefined) {
          return undefined;
        }
        if (locked.updated_at !== existing.updated_at) {
          throw new ChannelChangedError();
        }
        return await deps.channelStore.updateChannel({ ...key, name: body.name, manifest }, transaction);
      });
      if (record === undefined) {
        return c.json({ error: { message: `Channel not found: ${channelId}` } }, 404);
      }
      return c.json({ data: toWireChannel(record) }, 200);
    } catch (error) {
      if (
        error instanceof ChannelAgentTypeConflictError ||
        error instanceof ChannelNameConflictError ||
        error instanceof ChannelExternalRefConflictError ||
        error instanceof ChannelChangedError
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
