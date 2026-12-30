/**
 * Channels API (mounted at /api/v1/channels). List shows channels the caller created or whose agent they manage;
 * every other operation needs manage access to the channel's agent.
 */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { InvalidPageTokenError } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Authorizer } from '../auth/authorizer';
import { createdBySubjectFromRequestContext, hasAdminRole, type ResolveRequestContext } from '../auth/identity';
import { SlackManifestRejectedError, SlackUnavailableError, verifySlackManifest } from '../channels/slack/api';
import type { IAgentStore } from '../db/agentStore';
import {
  ChannelAgentNotFoundError,
  ChannelAgentTypeConflictError,
  ChannelExternalRefConflictError,
  type ChannelRecord,
  type IChannelStore,
} from '../db/channelStore';
import { isSecretRef, SecretRejectedError, type ISecretStore } from '../db/secretStore';
import type { WithTransaction } from '../db/transaction';
import {
  createChannelRoute,
  deleteChannelRoute,
  getChannelRoute,
  listChannelsRoute,
  updateChannelRoute,
} from '../routes/channelRoutes';
import type { Channel, ChannelManifest } from '../schemas/channel';
import { isRedactedSecretValue, MissingStoredSecretError, resolveStoredSecretValue } from '../utils/secretRedaction';
import { agentIfAccessible, resolveManagedAgentIds } from './agentAccess';

export interface ChannelsRouterDeps<TTransaction> {
  channelStore: IChannelStore<TTransaction>;
  secretStore: ISecretStore;
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
  authorizer: Authorizer;
}

const MISSING_SLACK_SECRETS = 'Slack signing secret and bot token are required';

/** Thrown inside the update transaction when the token or app changed after Slack was asked about it. */
class ChannelChangedError extends Error {
  constructor() {
    super('Channel changed while saving; retry');
    this.name = 'ChannelChangedError';
  }
}

/** 400 when Slack does not vouch for the manifest's credentials, 502 when Slack could not be asked. */
async function verifyManifestCredentials(manifest: Pick<ChannelManifest, 'app_id' | 'team_id' | 'bot_token'>) {
  try {
    await verifySlackManifest(manifest);
  } catch (error) {
    if (error instanceof SlackManifestRejectedError) {
      throw new HTTPException(400, { message: error.message, cause: error });
    }
    if (error instanceof SlackUnavailableError) {
      throw new HTTPException(502, { message: error.message, cause: error });
    }
    throw error;
  }
}

export function createChannelsRouter<TTransaction>(deps: ChannelsRouterDeps<TTransaction>) {
  const toWireChannel = (record: ChannelRecord): Channel => ({
    id: record.id,
    agent_name: record.agent_name,
    status: record.status,
    manifest: {
      ...record.manifest,
      signing_secret: deps.secretStore.toWireSecret(record.manifest.signing_secret),
      bot_token: deps.secretStore.toWireSecret(record.manifest.bot_token),
    },
    created_by_subject: record.created_by_subject,
    created_at: record.created_at,
    updated_at: record.updated_at,
  });

  /** The channel only when the caller may manage its agent, so missing and forbidden both answer 404. */
  const managedChannel = async (c: Context, id: string): Promise<ChannelRecord | undefined> => {
    const requestContext = deps.resolveRequestContext(c);
    const record = await deps.channelStore.getChannel({ tenant_id: requestContext.tenant_id, id });
    if (record === undefined) {
      return undefined;
    }
    const agent = await agentIfAccessible({
      authorizer: deps.authorizer,
      context: requestContext,
      action: 'manage',
      agent: await deps.resolveAgentStore(c).getAgent({ tenant_id: requestContext.tenant_id, id: record.agent_id }),
    });
    return agent === undefined ? undefined : record;
  };

  /** The value behind a secret field the caller sends; 400 when they may not use it. */
  const callerSecretValue = async ({ c, field }: { c: Context; field: string }): Promise<string> => {
    const context = deps.resolveRequestContext(c);
    try {
      await deps.secretStore.getSecret({ context, field });
      return await deps.secretStore.getSecretValue({ tenant_id: context.tenant_id, field });
    } catch (error) {
      if (error instanceof SecretRejectedError) {
        throw new HTTPException(400, { message: error.message, cause: error });
      }
      throw error;
    }
  };

  const listHandler: RouteHandler<typeof listChannelsRoute> = async c => {
    const { agent_names: agentNames, limit, page_token: pageToken } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    try {
      // Admins see every channel of the named agents. Everyone else: own + managed-agent.
      const created_by_or_agent_ids = hasAdminRole(requestContext)
        ? undefined
        : {
            created_by_subject_id: requestContext.subject.id,
            agent_ids: await resolveManagedAgentIds({
              store: deps.resolveAgentStore(c),
              context: requestContext,
              authorizer: deps.authorizer,
            }),
          };
      const { data, pagination } = await deps.channelStore.listChannels({
        tenant_id: requestContext.tenant_id,
        agent_names: agentNames,
        created_by_or_agent_ids,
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
    const record = await managedChannel(c, channelId);
    if (record === undefined) {
      return c.json({ error: { message: `Channel not found: ${channelId}` } }, 404);
    }
    return c.json({ data: toWireChannel(record) }, 200);
  };

  const createHandler: RouteHandler<typeof createChannelRoute> = async c => {
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const agent = await agentIfAccessible({
      authorizer: deps.authorizer,
      context: requestContext,
      action: 'manage',
      agent: await deps.resolveAgentStore(c).getAgent({ tenant_id: requestContext.tenant_id, name: body.agent_name }),
    });
    if (agent === undefined) {
      return c.json({ error: { message: `Agent not found: ${body.agent_name}` } }, 404);
    }
    if (isRedactedSecretValue(body.manifest.signing_secret) || isRedactedSecretValue(body.manifest.bot_token)) {
      return c.json({ error: { message: MISSING_SLACK_SECRETS } }, 400);
    }
    const [botToken] = await Promise.all([
      callerSecretValue({ c, field: body.manifest.bot_token }),
      callerSecretValue({ c, field: body.manifest.signing_secret }),
    ]);
    await verifyManifestCredentials({ ...body.manifest, bot_token: botToken });
    try {
      const record = await deps.withTransaction(transaction =>
        deps.channelStore.createChannel(
          {
            tenant_id: requestContext.tenant_id,
            agent_id: agent.id,
            agent_name: agent.name,
            status: body.status,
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
      if (error instanceof ChannelAgentTypeConflictError || error instanceof ChannelExternalRefConflictError) {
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
    const notFound = () => c.json({ error: { message: `Channel not found: ${channelId}` } }, 404);
    const existing = await managedChannel(c, channelId);
    if (existing === undefined) {
      return notFound();
    }
    // Slack is only asked when the token, app or workspace changes, and outside the transaction.
    const incomingToken = resolveStoredSecretValue({
      incoming: body.manifest.bot_token,
      existing: existing.manifest.bot_token,
    });
    const incomingSigningSecret = resolveStoredSecretValue({
      incoming: body.manifest.signing_secret,
      existing: existing.manifest.signing_secret,
    });
    const tokenChanged = incomingToken !== existing.manifest.bot_token;
    // Every reference is checked, kept or new. Kept raw values predate references and stay as they are.
    const fields = [
      { value: incomingToken, stored: existing.manifest.bot_token },
      { value: incomingSigningSecret, stored: existing.manifest.signing_secret },
    ]
      .filter(({ value, stored }) => isSecretRef(value) || value !== stored)
      .map(({ value }) => value);
    const values = await Promise.all(fields.map(field => callerSecretValue({ c, field })));
    if (
      tokenChanged ||
      body.manifest.app_id !== existing.manifest.app_id ||
      body.manifest.team_id !== existing.manifest.team_id
    ) {
      const botToken =
        values[fields.indexOf(incomingToken)] ??
        (await deps.secretStore.getSecretValue({ tenant_id: requestContext.tenant_id, field: incomingToken }));
      await verifyManifestCredentials({ ...body.manifest, bot_token: botToken });
    }

    try {
      // Kept secrets come from the locked row, so a concurrent rotation is never overwritten with an older value.
      const record = await deps.withTransaction(async transaction => {
        const locked = await deps.channelStore.getChannelForUpdate(key, transaction);
        if (locked === undefined) {
          return undefined;
        }
        const manifest: ChannelManifest = {
          ...body.manifest,
          signing_secret: resolveStoredSecretValue({
            incoming: body.manifest.signing_secret,
            existing: locked.manifest.signing_secret,
          }),
          bot_token: resolveStoredSecretValue({
            incoming: body.manifest.bot_token,
            existing: locked.manifest.bot_token,
          }),
        };
        // The token was checked against the row read before the lock; a rotation since then makes that check stale.
        if (manifest.bot_token !== incomingToken) {
          throw new ChannelChangedError();
        }
        return await deps.channelStore.updateChannel({ ...key, status: body.status, manifest }, transaction);
      });
      if (record === undefined) {
        return notFound();
      }
      return c.json({ data: toWireChannel(record) }, 200);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        return c.json({ error: { message: MISSING_SLACK_SECRETS } }, 400);
      }
      if (
        error instanceof ChannelAgentTypeConflictError ||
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
    const notFound = () => c.json({ error: { message: `Channel not found: ${channelId}` } }, 404);
    if ((await managedChannel(c, channelId)) === undefined) {
      return notFound();
    }
    const deleted = await deps.withTransaction(transaction =>
      deps.channelStore.deleteChannel({ tenant_id: requestContext.tenant_id, id: channelId }, transaction),
    );
    return deleted ? c.json({}, 200) : notFound();
  };

  const router = new OpenAPIHono();
  router.openapi(listChannelsRoute, listHandler);
  router.openapi(createChannelRoute, createHandler);
  router.openapi(getChannelRoute, getHandler);
  router.openapi(updateChannelRoute, updateHandler);
  router.openapi(deleteChannelRoute, deleteHandler);
  return router;
}
