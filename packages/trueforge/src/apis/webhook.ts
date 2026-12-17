/**
 * Slack Events API webhook (mounted at /api/v1/webhooks/slack): one Request URL for every Slack app,
 * with the channel found from the app id in the body. No TrueForge auth: the Slack request signature
 * authenticates. Not part of the OpenAPI document.
 */
import type { Sessions } from '@truefoundry/trueforge-core/agent-session';
import { extractErrorLogFields } from '@truefoundry/trueforge-core/core';
import { Hono } from 'hono';
import type { Logger } from 'winston';
import { z } from 'zod';
import { requestContextFromCreatedBySubject } from '../auth/identity';
import { channelTurnSubject, startChannelTurn } from '../channels/channelTurns';
import { slackUserName } from '../channels/slack/api';
import { decideInbound } from '../channels/slack/gate';
import { isSignedSlackRequest, slackInboundEvent, type SlackInboundEvent } from '../channels/slack/inbound';
import type { ChannelRecord, IChannelStore } from '../db/channelStore';
import { updateLogContext } from '../logger';
import { serverTurnExecutionDeps, type ServerTurnExecutionDeps } from './serverTurns';

export const SLACK_WEBHOOK_PATH = '/api/v1/webhooks/slack';

const SlackEnvelopeSchema = z.looseObject({
  type: z.string(),
  challenge: z.string().optional(),
  api_app_id: z.string().optional(),
});

export interface SlackWebhookRouterDeps<TTransaction> extends ServerTurnExecutionDeps<TTransaction> {
  channelStore: IChannelStore<TTransaction>;
  sessions: Sessions<TTransaction>;
}

/** Falls back to the user id when Slack cannot say who wrote the message. */
async function speakerName({
  author,
  channel,
  logger,
}: {
  author: SlackInboundEvent['author'];
  channel: ChannelRecord;
  logger: Logger;
}): Promise<string> {
  if ('name' in author) {
    return author.name;
  }
  try {
    return await slackUserName({ botToken: channel.manifest.bot_token, userId: author.user_id });
  } catch (error) {
    logger.warn('Slack webhook: could not look up the speaker', {
      channel_id: channel.id,
      ...extractErrorLogFields(error),
    });
    return author.user_id;
  }
}

/**
 * Anything Slack cannot act on gets 200: a 4xx/5xx makes Slack retry and eventually disable the app's
 * event subscription. A bad signature gets 401.
 */
export function createSlackWebhookRouter<TTransaction>(deps: SlackWebhookRouterDeps<TTransaction>) {
  const { channelStore, logger } = deps;
  const router = new Hono();
  router.post('/', async c => {
    const body = await c.req.text();
    const payload: unknown = await c.req.json().catch(() => undefined);
    const envelope = SlackEnvelopeSchema.safeParse(payload);
    if (!envelope.success) {
      return c.body(null, 400);
    }
    if (envelope.data.type === 'url_verification') {
      // Carries no app id, so it cannot be matched to a signing secret; echoing the challenge reveals nothing.
      const { challenge } = envelope.data;
      return challenge === undefined ? c.body(null, 400) : c.json({ challenge }, 200);
    }
    if (envelope.data.api_app_id === undefined) {
      return c.body(null, 200);
    }
    const channel = await channelStore.getChannelByExternalRef({
      type: 'slack',
      external_ref: envelope.data.api_app_id,
    });
    if (channel === undefined) {
      return c.body(null, 200);
    }
    updateLogContext({ tenant_id: channel.tenant_id });
    const eventLog = { channel_id: channel.id, agent_id: channel.agent_id };
    if (
      !(await isSignedSlackRequest({
        body,
        headers: c.req.raw.headers,
        signingSecret: channel.manifest.signing_secret,
      }))
    ) {
      return c.body(null, 401);
    }
    if (channel.status !== 'active') {
      logger.info('Slack webhook: channel paused', eventLog);
      return c.body(null, 200);
    }

    const inbound = slackInboundEvent({ payload, teamId: channel.manifest.team_id });
    if (inbound === undefined) {
      return c.body(null, 200);
    }
    const messageLog = { ...eventLog, message_id: inbound.messageId, thread_ref: inbound.threadRef };
    const subscription = await channelStore.getChannelSubscription({
      tenant_id: channel.tenant_id,
      channel_id: channel.id,
      thread_ref: inbound.threadRef,
    });
    const decision = decideInbound({
      message: inbound.message,
      continuesConversation: channel.manifest.continues_conversation,
      subscribedThread: subscription !== undefined,
    });
    logger.info('Slack webhook: message classified', { ...messageLog, route: inbound.message.route, ...decision });
    if (decision.action !== 'respond') {
      return c.body(null, 200);
    }

    const agent = await deps.agentStore.getAgent({ tenant_id: channel.tenant_id, id: channel.agent_id });
    if (agent === undefined) {
      logger.warn('Slack webhook: channel agent not found', messageLog);
      return c.body(null, 200);
    }
    c.set(
      'request_context',
      requestContextFromCreatedBySubject({
        tenant_id: channel.tenant_id,
        created_by_subject: channelTurnSubject(agent),
        user_credential: null,
      }),
    );
    try {
      const speaker = await speakerName({ author: inbound.author, channel, logger });
      const started = await startChannelTurn({
        channel,
        agent,
        threadRef: inbound.threadRef,
        subscription,
        content: `${speaker} - ${inbound.text}`,
        sessions: deps.sessions,
        channelStore,
        execution: serverTurnExecutionDeps({ c, agent, deps }),
      });
      logger.info('Slack webhook: turn started', { ...messageLog, ...started });
    } catch (error) {
      logger.error('Slack webhook: turn could not start', { ...messageLog, ...extractErrorLogFields(error) });
    }
    return c.body(null, 200);
  });
  return router;
}
