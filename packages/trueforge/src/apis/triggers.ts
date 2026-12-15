/**
 * Triggers API (mounted at /api/v1/triggers). Only tenant admins manage triggers.
 */
import { SlackApiError } from '@chat-adapter/slack/api';
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { InvalidPageTokenError } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Authorizer } from '../auth/authorizer';
import { createdBySubjectFromRequestContext, hasAdminRole, type ResolveRequestContext } from '../auth/identity';
import { channelAgentViolations } from '../channels/agentValidation';
import type { SlackBotIdentity, VerifySlackBotToken } from '../channels/slack/slackApi';
import configuration from '../config';
import type { AgentRecord, IAgentStore } from '../db/agentStore';
import type { WithTransaction } from '../db/transaction';
import {
  TriggerExternalRefConflictError,
  TriggerNameConflictError,
  type ITriggerStore,
  type TriggerRecord,
} from '../db/triggerStore';
import {
  createTriggerRoute,
  deleteTriggerRoute,
  getTriggerRoute,
  listTriggersRoute,
  updateTriggerRoute,
} from '../routes/triggerRoutes';
import type { StoredTriggerManifest, Trigger, TriggerManifest } from '../schemas/trigger';
import {
  isRedactedSecretValue,
  MissingStoredSecretError,
  resolveStoredSecretValue,
  toRedactedSecretValue,
} from '../utils/secretRedaction';
import { agentIfAccessible } from './agentAccess';
import { SLACK_EVENTS_PATH } from './slackWebhook';

export interface TriggersRouterDeps<TTransaction> {
  triggerStore: ITriggerStore<TTransaction>;
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  verifySlackBotToken: VerifySlackBotToken;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
  authorizer: Authorizer;
}

const FORBIDDEN_TRIGGER_WRITE = 'Only tenant admins can manage triggers';

/** Thrown inside the update transaction when the row moved after it was read. */
class TriggerChangedError extends Error {
  constructor() {
    super('Trigger changed concurrently; retry');
    this.name = 'TriggerChangedError';
  }
}

function slackWebhookUrl(requestUrl: string): string {
  const base = configuration.PUBLIC_BASE_URL === '' ? new URL(requestUrl).origin : configuration.PUBLIC_BASE_URL;
  return `${base.replace(/\/+$/, '')}${SLACK_EVENTS_PATH}`;
}

function toWireTrigger({ record, webhookUrl }: { record: TriggerRecord; webhookUrl: string }): Trigger {
  const { bot_user_id, team_id, ...manifest } = record.manifest;
  return {
    id: record.id,
    type: record.type,
    agent_name: record.agent_name,
    name: record.name,
    manifest: {
      ...manifest,
      signing_secret: toRedactedSecretValue(manifest.signing_secret),
      bot_token: toRedactedSecretValue(manifest.bot_token),
    },
    bot_user_id,
    team_id,
    webhook_url: webhookUrl,
    created_by_subject: record.created_by_subject,
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
}

function violationsMessage({ agent, violations }: { agent: AgentRecord; violations: string[] }): string {
  return `Agent "${agent.name}" cannot run from a channel: ${violations.join(' ')}`;
}

export function createTriggersRouter<TTransaction>(deps: TriggersRouterDeps<TTransaction>) {
  /** Asks Slack who the token belongs to and checks it is the app the manifest names. */
  async function resolveBotIdentity(manifest: TriggerManifest): Promise<SlackBotIdentity> {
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

  const listHandler: RouteHandler<typeof listTriggersRoute> = async c => {
    const { agent_name: agentName, limit, page_token: pageToken } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    let agentId: string | undefined;
    if (agentName !== undefined) {
      const agent = await agentIfAccessible({
        authorizer: deps.authorizer,
        context: requestContext,
        action: 'read',
        agent: await deps.resolveAgentStore(c).getAgent({ tenant_id: requestContext.tenant_id, name: agentName }),
      });
      if (agent === undefined) {
        return c.json({ error: { message: `Agent not found: ${agentName}` } }, 404);
      }
      agentId = agent.id;
    } else if (!hasAdminRole(requestContext)) {
      return c.json({ error: { message: 'Filter by agent_name to list triggers' } }, 403);
    }
    try {
      const { data, pagination } = await deps.triggerStore.listTriggers({
        tenant_id: requestContext.tenant_id,
        agent_id: agentId,
        limit,
        page_token: pageToken,
      });
      const webhookUrl = slackWebhookUrl(c.req.url);
      return c.json({ data: data.map(record => toWireTrigger({ record, webhookUrl })), pagination }, 200);
    } catch (error) {
      if (error instanceof InvalidPageTokenError) {
        throw new HTTPException(400, { message: error.message, cause: error });
      }
      throw error;
    }
  };

  const getHandler: RouteHandler<typeof getTriggerRoute> = async c => {
    const { trigger_id: triggerId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const record = await deps.triggerStore.getTrigger({ tenant_id: requestContext.tenant_id, id: triggerId });
    const visible =
      record !== undefined &&
      (hasAdminRole(requestContext) ||
        (await agentIfAccessible({
          authorizer: deps.authorizer,
          context: requestContext,
          action: 'read',
          agent: await deps.resolveAgentStore(c).getAgent({ tenant_id: requestContext.tenant_id, id: record.agent_id }),
        })) !== undefined);
    if (record === undefined || !visible) {
      return c.json({ error: { message: `Trigger not found: ${triggerId}` } }, 404);
    }
    return c.json({ data: toWireTrigger({ record, webhookUrl: slackWebhookUrl(c.req.url) }) }, 200);
  };

  const createHandler: RouteHandler<typeof createTriggerRoute> = async c => {
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    if (!hasAdminRole(requestContext)) {
      return c.json({ error: { message: FORBIDDEN_TRIGGER_WRITE } }, 403);
    }
    const agent = await deps
      .resolveAgentStore(c)
      .getAgent({ tenant_id: requestContext.tenant_id, name: body.agent_name });
    if (agent === undefined) {
      return c.json({ error: { message: `Agent not found: ${body.agent_name}` } }, 404);
    }
    const violations = channelAgentViolations(agent.manifest);
    if (violations.length > 0) {
      return c.json({ error: { message: violationsMessage({ agent, violations }) } }, 422);
    }
    if (isRedactedSecretValue(body.manifest.signing_secret) || isRedactedSecretValue(body.manifest.bot_token)) {
      return c.json({ error: { message: 'Slack signing secret and bot token are required' } }, 400);
    }
    const identity = await resolveBotIdentity(body.manifest);
    const manifest: StoredTriggerManifest = {
      ...body.manifest,
      bot_user_id: identity.bot_user_id,
      team_id: identity.team_id,
    };
    try {
      const record = await deps.withTransaction(transaction =>
        deps.triggerStore.createTrigger(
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
      return c.json({ data: toWireTrigger({ record, webhookUrl: slackWebhookUrl(c.req.url) }) }, 201);
    } catch (error) {
      if (error instanceof TriggerNameConflictError || error instanceof TriggerExternalRefConflictError) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const updateHandler: RouteHandler<typeof updateTriggerRoute> = async c => {
    const { trigger_id: triggerId } = c.req.valid('param');
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    if (!hasAdminRole(requestContext)) {
      return c.json({ error: { message: FORBIDDEN_TRIGGER_WRITE } }, 403);
    }
    const key = { tenant_id: requestContext.tenant_id, id: triggerId };
    const existing = await deps.triggerStore.getTrigger(key);
    if (existing === undefined) {
      return c.json({ error: { message: `Trigger not found: ${triggerId}` } }, 404);
    }
    const agent = await deps
      .resolveAgentStore(c)
      .getAgent({ tenant_id: requestContext.tenant_id, name: body.agent_name });
    if (agent === undefined) {
      return c.json({ error: { message: `Agent not found: ${body.agent_name}` } }, 404);
    }
    const violations = channelAgentViolations(agent.manifest);
    if (violations.length > 0) {
      return c.json({ error: { message: violationsMessage({ agent, violations }) } }, 422);
    }

    let incoming: TriggerManifest;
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
        throw new HTTPException(400, { message: 'Slack signing secret and bot token are required', cause: error });
      }
      throw error;
    }
    // Slack is only asked again when the token or app changes; this call stays outside the transaction.
    const identity =
      incoming.bot_token === existing.manifest.bot_token && incoming.app_id === existing.manifest.app_id
        ? { bot_user_id: existing.manifest.bot_user_id, team_id: existing.manifest.team_id }
        : await resolveBotIdentity(incoming);
    const manifest: StoredTriggerManifest = {
      ...incoming,
      bot_user_id: identity.bot_user_id,
      team_id: identity.team_id,
    };

    try {
      const record = await deps.withTransaction(async transaction => {
        const locked = await deps.triggerStore.getTriggerForUpdate(key, transaction);
        if (locked === undefined) {
          return undefined;
        }
        if (locked.updated_at !== existing.updated_at) {
          throw new TriggerChangedError();
        }
        return await deps.triggerStore.updateTrigger(
          { ...key, agent_id: agent.id, agent_name: agent.name, name: body.name, manifest },
          transaction,
        );
      });
      if (record === undefined) {
        return c.json({ error: { message: `Trigger not found: ${triggerId}` } }, 404);
      }
      return c.json({ data: toWireTrigger({ record, webhookUrl: slackWebhookUrl(c.req.url) }) }, 200);
    } catch (error) {
      if (
        error instanceof TriggerNameConflictError ||
        error instanceof TriggerExternalRefConflictError ||
        error instanceof TriggerChangedError
      ) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const deleteHandler: RouteHandler<typeof deleteTriggerRoute> = async c => {
    const { trigger_id: triggerId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    if (!hasAdminRole(requestContext)) {
      return c.json({ error: { message: FORBIDDEN_TRIGGER_WRITE } }, 403);
    }
    const deleted = await deps.withTransaction(transaction =>
      deps.triggerStore.deleteTrigger({ tenant_id: requestContext.tenant_id, id: triggerId }, transaction),
    );
    if (!deleted) {
      return c.json({ error: { message: `Trigger not found: ${triggerId}` } }, 404);
    }
    return c.json({}, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listTriggersRoute, listHandler);
  router.openapi(createTriggerRoute, createHandler);
  router.openapi(getTriggerRoute, getHandler);
  router.openapi(updateTriggerRoute, updateHandler);
  router.openapi(deleteTriggerRoute, deleteHandler);
  return router;
}
