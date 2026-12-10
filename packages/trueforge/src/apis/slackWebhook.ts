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
import type { Logger } from 'winston';
import { decideInbound } from '../channels/slack/gate';
import type { ITriggerStore } from '../db/triggerStore';
import { updateLogContext } from '../logger';

export const SLACK_WEBHOOK_MOUNT_PATH = '/api/v1/channels/slack';
const SLACK_EVENTS_ROUTE = '/events';
/** One Events API request URL shared by every Slack app; the app is identified from the body. */
export const SLACK_EVENTS_PATH = `${SLACK_WEBHOOK_MOUNT_PATH}${SLACK_EVENTS_ROUTE}`;

export interface SlackWebhookRouterDeps<TTransaction> {
  triggerStore: ITriggerStore<TTransaction>;
  logger: Logger;
}

/**
 * Anything Slack cannot act on gets 200: a 4xx/5xx makes Slack retry and eventually disable
 * the app's event subscription. Only a bad signature gets 401.
 */
export function createSlackWebhookRouter<TTransaction>(deps: SlackWebhookRouterDeps<TTransaction>) {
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
    if (payload.kind !== 'app_mention' && payload.kind !== 'direct_message') {
      deps.logger.info('Slack webhook: unsupported payload ignored', { kind: payload.kind });
      return c.body(null, 200);
    }
    if (payload.apiAppId === undefined) {
      deps.logger.info('Slack webhook: event without api_app_id ignored', { event_id: payload.eventId });
      return c.body(null, 200);
    }

    const trigger = await deps.triggerStore.getTriggerByExternalRef({ type: 'slack', external_ref: payload.apiAppId });
    if (trigger === undefined) {
      deps.logger.info('Slack webhook: no trigger for app', {
        api_app_id: payload.apiAppId,
        event_id: payload.eventId,
      });
      return c.body(null, 200);
    }
    try {
      await verifySlackSignature(rawBody, c.req.raw.headers, { signingSecret: trigger.manifest.signing_secret });
    } catch (error) {
      if (error instanceof SlackWebhookVerificationError) {
        deps.logger.warn('Slack webhook: signature rejected', {
          trigger_id: trigger.id,
          event_id: payload.eventId,
          reason: error.message,
        });
        return c.body(null, 401);
      }
      throw error;
    }
    updateLogContext({ tenant_id: trigger.tenant_id });
    if (trigger.status !== 'active') {
      deps.logger.info('Slack webhook: trigger paused', { trigger_id: trigger.id, event_id: payload.eventId });
      return c.body(null, 200);
    }

    const decision = decideInbound({
      message: payload,
      botUserId: trigger.manifest.bot_user_id,
      respondTo: trigger.manifest.respond_to,
    });
    deps.logger.info('Slack webhook: event classified', {
      trigger_id: trigger.id,
      agent_id: trigger.agent_id,
      event_id: payload.eventId,
      event_kind: payload.kind,
      retry_num: payload.retry?.num,
      retry_reason: payload.retry?.reason,
      ...decision,
    });
    return c.body(null, 200);
  });
  return router;
}
