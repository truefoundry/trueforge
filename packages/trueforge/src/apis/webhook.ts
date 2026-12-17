/**
 * Slack Events API webhook (mounted at /api/v1/webhooks/slack): one Request URL for every Slack app,
 * with the channel found from the app id in the body. No TrueForge auth: the Slack request signature
 * authenticates. Not part of the OpenAPI document.
 */
import { Hono } from 'hono';
import type { Logger } from 'winston';
import { z } from 'zod';
import { decideInbound } from '../channels/slack/gate';
import { isSignedSlackRequest, slackInboundEvent } from '../channels/slack/inbound';
import type { IChannelStore } from '../db/channelStore';
import { updateLogContext } from '../logger';

export const SLACK_WEBHOOK_PATH = '/api/v1/webhooks/slack';

const SlackEnvelopeSchema = z.looseObject({
  type: z.string(),
  challenge: z.string().optional(),
  api_app_id: z.string().optional(),
});

export interface SlackWebhookRouterDeps<TTransaction> {
  channelStore: IChannelStore<TTransaction>;
  logger: Logger;
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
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
    const payload = parseJson(body);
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
    if (channel.status !== 'active') {
      logger.info('Slack webhook: channel paused', eventLog);
      return c.body(null, 200);
    }
    if (
      !(await isSignedSlackRequest({
        body,
        headers: c.req.raw.headers,
        signingSecret: channel.manifest.signing_secret,
      }))
    ) {
      return c.body(null, 401);
    }

    const inbound = slackInboundEvent(payload);
    if (inbound === undefined) {
      return c.body(null, 200);
    }
    // No thread is subscribed yet, so plain replies in threads are ignored.
    const decision = decideInbound({
      message: inbound.message,
      continuesConversation: channel.manifest.continues_conversation,
      subscribedThread: false,
    });
    logger.info('Slack webhook: message classified', {
      ...eventLog,
      message_id: inbound.messageId,
      thread_id: inbound.threadId,
      route: inbound.message.route,
      ...decision,
    });
    return c.body(null, 200);
  });
  return router;
}
