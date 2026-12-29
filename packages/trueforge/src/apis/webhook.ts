/**
 * Slack Events API webhook (mounted at /api/v1/webhooks/slack): one Request URL for every Slack app,
 * with the channel found from the app id in the body. No TrueForge auth: the Slack request signature
 * authenticates. Not part of the OpenAPI document.
 */
import type { Sessions, UserInputPolicy } from '@truefoundry/trueforge-core/agent-session';
import { extractErrorLogFields } from '@truefoundry/trueforge-core/core';
import { Hono } from 'hono';
import type { Logger } from 'winston';
import { z } from 'zod';
import { requestContextFromCreatedBySubject } from '../auth/identity';
import { channelTurnSubject, prepareChannelTurn } from '../channels/channelTurns';
import { slackUserName } from '../channels/slack/api';
import { decideInbound } from '../channels/slack/gate';
import { isSignedSlackRequest, slackInboundEvent, slackTurnContent, type SlackSender } from '../channels/slack/inbound';
import configuration from '../config';
import type { ChannelRecord } from '../db/channelStore';
import { updateLogContext } from '../logger';
import { serverTurnExecutionDeps, type ServerTurnExecutionDeps } from './serverTurns';
import { startTurnInProcess } from './turns';

export const SLACK_WEBHOOK_PATH = '/api/v1/webhooks/slack';

/** A channel cannot show approval, sign-in or question prompts. */
export const CHANNEL_USER_INPUT_POLICY: UserInputPolicy = {
  approval_auto_response: {
    status: 'deny',
    reason:
      'This tool needs human approval, which cannot be requested in a channel. It was not run. ' +
      'Do not retry it; continue without it or tell the user it needs approval.',
  },
  mcp_auth_auto_response: {
    status: 'deny',
    reason:
      'This MCP server is not authenticated, and sign-in cannot be requested in a channel. The call was not run. ' +
      'Do not retry it. Continue without it if you can. If you hit a roadblock without it, ' +
      'tell the user this server needs to be authenticated, then stop.',
  },
  ask_user_questions: false,
};

const SlackEnvelopeSchema = z.looseObject({
  type: z.string(),
  challenge: z.string().optional(),
  api_app_id: z.string().optional(),
  team_id: z.string().optional(),
});

export interface SlackWebhookRouterDeps<TTransaction> extends ServerTurnExecutionDeps<TTransaction> {
  sessions: Sessions<TTransaction>;
}

/** Falls back to the user id when Slack cannot say who wrote the message. */
async function speakerName({
  sender,
  channel,
  logger,
}: {
  sender: SlackSender;
  channel: ChannelRecord;
  logger: Logger;
}): Promise<string> {
  if (sender.type === 'integration') {
    return sender.name;
  }
  try {
    return await slackUserName({ botToken: channel.manifest.bot_token, userId: sender.user_id });
  } catch (error) {
    logger.warn('Slack webhook: could not look up the speaker', {
      channel_id: channel.id,
      ...extractErrorLogFields(error),
    });
    return sender.user_id;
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
    if (!configuration.CHANNELS_ENABLED) {
      return c.body(null, 200);
    }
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
    // Every workspace the app is installed in signs with the same secret; only the channel's workspace may reach it.
    if (envelope.data.team_id !== channel.manifest.team_id) {
      logger.warn('Slack webhook: event from another workspace', { ...eventLog, team_id: envelope.data.team_id });
      return c.body(null, 200);
    }

    const inbound = slackInboundEvent(payload);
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
    // Bound before answering Slack, so the turn never reads this request after it ends.
    c.set(
      'request_context',
      requestContextFromCreatedBySubject({
        tenant_id: channel.tenant_id,
        created_by_subject: channelTurnSubject(agent),
        user_credential: null,
      }),
    );
    const execution = serverTurnExecutionDeps({ c, agent, deps });
    const startTurn = async () => {
      try {
        const speaker = await speakerName({ sender: inbound.sender, channel, logger });
        const turn = await prepareChannelTurn({
          channel,
          agent,
          threadRef: inbound.threadRef,
          subscription,
          content: slackTurnContent({ speaker, inbound, reason: decision.reason }),
          sessions: deps.sessions,
          channelStore,
        });
        const started = await startTurnInProcess({
          ...turn,
          userInputPolicy: CHANNEL_USER_INPUT_POLICY,
          deps: execution,
        });
        logger.info('Slack webhook: turn started', {
          ...messageLog,
          session_id: turn.session.session_id,
          turn_id: started.id,
        });
      } catch (error) {
        logger.error('Slack webhook: turn could not start', { ...messageLog, ...extractErrorLogFields(error) });
      }
    };
    // Slack retries anything not answered within 3 seconds, so the turn starts after the reply.
    void startTurn();
    return c.body(null, 200);
  });
  return router;
}
