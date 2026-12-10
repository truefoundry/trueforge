/**
 * Slack Events API webhook (mounted at /api/v1/channels/slack). No TrueFoundry auth: the Slack
 * request signature is the only authentication. Not part of the OpenAPI document.
 */
import {
  parseSlackWebhookBody,
  SlackWebhookParseError,
  SlackWebhookVerificationError,
  verifySlackSignature,
  type SlackWebhookPayload,
} from '@chat-adapter/slack/webhook';
import { Hono } from 'hono';
import { requestContextFromCreatedBySubject } from '../auth/identity';
import { channelAgentViolations } from '../channels/agentValidation';
import { KeyedMutex } from '../channels/keyedMutex';
import { decideInbound, parseSlackThreadReply, slackThreadRef, type SlackInboundMessage } from '../channels/slack/gate';
import {
  AGENT_UNAVAILABLE_NOTICE,
  postChannelNotice,
  startChannelTurn,
  triggerBotSubject,
} from '../channels/startChannelTurn';
import type { ITriggerStore } from '../db/triggerStore';
import { updateLogContext } from '../logger';
import { serverTurnExecutionDeps, type ServerTurnExecutionDeps } from './serverTurns';

export const SLACK_WEBHOOK_MOUNT_PATH = '/api/v1/channels/slack';
const SLACK_EVENTS_ROUTE = '/events';
/** One Events API request URL shared by every Slack app; the app is identified from the body. */
export const SLACK_EVENTS_PATH = `${SLACK_WEBHOOK_MOUNT_PATH}${SLACK_EVENTS_ROUTE}`;

/** Slack's retry reason when it got no response in time: we most likely already took the original. */
const SLACK_RETRY_REASON_TIMEOUT = 'http_timeout';

export interface SlackWebhookRouterDeps<TTransaction> extends ServerTurnExecutionDeps<TTransaction> {
  triggerStore: ITriggerStore<TTransaction>;
}

function inboundMessage(payload: SlackWebhookPayload): SlackInboundMessage | undefined {
  switch (payload.kind) {
    case 'app_mention':
    case 'direct_message':
      return payload;
    case 'unsupported':
      return parseSlackThreadReply(payload);
    default:
      return undefined;
  }
}

/**
 * Anything Slack cannot act on gets 200: a 4xx/5xx makes Slack retry and eventually disable
 * the app's event subscription. Only a bad signature gets 401. Turns run after the 200.
 */
export function createSlackWebhookRouter<TTransaction>(deps: SlackWebhookRouterDeps<TTransaction>) {
  const { logger, triggerStore } = deps;
  const threadLocks = new KeyedMutex();
  const router = new Hono();
  router.post(SLACK_EVENTS_ROUTE, async c => {
    // Read raw: the signature covers the exact bytes Slack sent.
    const rawBody = await c.req.text();
    let payload: SlackWebhookPayload;
    try {
      payload = parseSlackWebhookBody(rawBody, {
        contentType: c.req.header('content-type') ?? null,
        headers: c.req.raw.headers,
      });
    } catch (error) {
      if (error instanceof SlackWebhookParseError) {
        return c.body(null, 400);
      }
      throw error;
    }
    if (payload.kind === 'url_verification') {
      // Carries no app id, so it cannot be matched to a signing secret; echoing the challenge reveals nothing.
      return c.json({ challenge: payload.challenge }, 200);
    }
    const message = inboundMessage(payload);
    if (message?.apiAppId === undefined) {
      logger.debug('Slack webhook: payload not addressed to a bot ignored', { kind: payload.kind });
      return c.body(null, 200);
    }

    const trigger = await triggerStore.getTriggerByExternalRef({ type: 'slack', external_ref: message.apiAppId });
    if (trigger === undefined) {
      logger.info('Slack webhook: no trigger for app', { api_app_id: message.apiAppId, event_id: message.eventId });
      return c.body(null, 200);
    }
    try {
      await verifySlackSignature(rawBody, c.req.raw.headers, { signingSecret: trigger.manifest.signing_secret });
    } catch (error) {
      if (error instanceof SlackWebhookVerificationError) {
        logger.warn('Slack webhook: signature rejected', {
          trigger_id: trigger.id,
          event_id: message.eventId,
          reason: error.message,
        });
        return c.body(null, 401);
      }
      throw error;
    }
    updateLogContext({ tenant_id: trigger.tenant_id });
    const eventLog = { trigger_id: trigger.id, agent_id: trigger.agent_id, event_id: message.eventId };
    if (trigger.status !== 'active') {
      logger.info('Slack webhook: trigger paused', eventLog);
      return c.body(null, 200);
    }
    if (payload.retry?.reason === SLACK_RETRY_REASON_TIMEOUT) {
      logger.info('Slack webhook: timed-out retry ignored', { ...eventLog, retry_num: payload.retry.num });
      return c.body(null, 200);
    }

    const subscribedThread =
      message.kind === 'thread_reply' &&
      trigger.manifest.continue_threads &&
      (await triggerStore.getChannelThread({ trigger_id: trigger.id, thread_ref: slackThreadRef(message) })) !==
        undefined;
    const decision = decideInbound({
      message,
      botUserId: trigger.manifest.bot_user_id,
      respondTo: trigger.manifest.respond_to,
      subscribedThread,
    });
    logger.info('Slack webhook: event classified', { ...eventLog, event_kind: message.kind, ...decision });
    if (decision.action === 'ignore') {
      return c.body(null, 200);
    }

    // The agent may have changed since the trigger was saved.
    const agent = await deps.agentStore.getAgent({ tenant_id: trigger.tenant_id, id: trigger.agent_id });
    const violations = agent === undefined ? ['Agent no longer exists.'] : channelAgentViolations(agent.manifest);
    if (agent === undefined || violations.length > 0) {
      logger.warn('Slack webhook: agent cannot run from a channel', { ...eventLog, violations });
      void postChannelNotice({ trigger, message, text: AGENT_UNAVAILABLE_NOTICE, logger });
      return c.body(null, 200);
    }

    c.set(
      'request_context',
      requestContextFromCreatedBySubject({
        tenant_id: trigger.tenant_id,
        created_by_subject: triggerBotSubject(trigger),
        user_credential: null,
      }),
    );
    // Resolved before responding so the turn never reads this request after it ends.
    const execution = serverTurnExecutionDeps({ c, agent, deps });
    void startChannelTurn({
      request: { trigger, agent, message, threadRef: decision.thread_ref },
      execution,
      deps: { sessions: deps.sessions, triggerStore, logger, threadLocks },
    });
    return c.body(null, 200);
  });
  return router;
}
