import {
  isBotMention,
  type SlackAppMentionPayload,
  type SlackDirectMessagePayload,
  type SlackUnsupportedPayload,
} from '@chat-adapter/slack/webhook';
import { z } from 'zod';
import type { TriggerRespondTo } from '../../schemas/trigger';

/** Message subtypes that are edits, deletions or membership noise rather than something said to the bot. */
const IGNORED_SUBTYPES = new Set([
  'message_changed',
  'message_deleted',
  'message_replied',
  'channel_join',
  'channel_leave',
  'group_join',
  'group_leave',
]);

const SlackThreadReplyEnvelopeSchema = z.object({
  type: z.literal('event_callback'),
  api_app_id: z.string().min(1),
  team_id: z.string().min(1),
  event_id: z.string().optional(),
  event: z.looseObject({
    type: z.literal('message'),
    channel: z.string().min(1),
    channel_type: z.enum(['channel', 'group', 'mpim']).optional(),
    ts: z.string().min(1),
    thread_ts: z.string().min(1),
    user: z.string().optional(),
    bot_id: z.string().optional(),
    subtype: z.string().optional(),
    text: z.string().optional(),
  }),
});

/** A plain reply inside a channel thread. */
export interface SlackThreadReplyPayload {
  kind: 'thread_reply';
  apiAppId: string;
  eventId: string | undefined;
  teamId: string;
  channelId: string;
  threadTs: string;
  ts: string;
  userId: string | undefined;
  botId: string | undefined;
  subtype: string | undefined;
  text: string;
  /** The inner Events API `event` object. */
  raw: Record<string, unknown>;
}

/** Messages that can address the bot: SDK-classified mentions and DMs, plus thread replies. */
export type SlackInboundMessage = SlackAppMentionPayload | SlackDirectMessagePayload | SlackThreadReplyPayload;

/** Why a message starts a turn: the bot was mentioned, messaged directly, or a followed thread got a reply. */
export type RespondReason = 'mention' | 'dm' | 'thread_reply';

export type InboundDecision =
  | { action: 'respond'; reason: RespondReason; thread_ref: string }
  | {
      action: 'ignore';
      reason:
        | 'ignored_subtype'
        | 'own_message'
        | 'other_bot'
        | 'mentions_disabled'
        | 'dms_disabled'
        | 'duplicate_of_app_mention'
        | 'not_addressed';
    };

/**
 * The SDK classifies thread replies in channels as `unsupported`, so they are read from the raw
 * envelope. Undefined for anything that is not a reply in a channel thread.
 */
export function parseSlackThreadReply(payload: SlackUnsupportedPayload): SlackThreadReplyPayload | undefined {
  const parsed = SlackThreadReplyEnvelopeSchema.safeParse(payload.raw);
  if (!parsed.success || parsed.data.event.thread_ts === parsed.data.event.ts) {
    return undefined;
  }
  const { data } = parsed;
  return {
    kind: 'thread_reply',
    apiAppId: data.api_app_id,
    eventId: data.event_id,
    teamId: data.team_id,
    channelId: data.event.channel,
    threadTs: data.event.thread_ts,
    ts: data.event.ts,
    userId: data.event.user,
    botId: data.event.bot_id,
    subtype: data.event.subtype,
    text: data.event.text ?? '',
    raw: data.event,
  };
}

/** A Slack thread's identity: replies share the root message's `ts`; a top-level message is its own root. */
export interface SlackThread {
  teamId: string;
  channelId: string;
  threadTs: string;
}

export function slackThreadOf(message: SlackInboundMessage): SlackThread {
  if (message.kind === 'thread_reply') {
    return { teamId: message.teamId, channelId: message.channelId, threadTs: message.threadTs };
  }
  const { teamId, channelId, threadTs } = message.continuation;
  return { teamId: teamId ?? '', channelId, threadTs };
}

export function buildSlackThreadRef({ teamId, channelId, threadTs }: SlackThread): string {
  return `slack:${teamId}:${channelId}:${threadTs}`;
}

export function slackThreadRef(message: SlackInboundMessage): string {
  return buildSlackThreadRef(slackThreadOf(message));
}

function sentByBot(message: SlackInboundMessage): boolean {
  if (message.kind === 'app_mention') {
    return typeof message.raw['bot_id'] === 'string';
  }
  return message.botId !== undefined || message.subtype === 'bot_message';
}

function hasIgnoredSubtype(message: SlackInboundMessage): boolean {
  return message.kind !== 'app_mention' && message.subtype !== undefined && IGNORED_SUBTYPES.has(message.subtype);
}

/**
 * Decides whether an inbound Slack message should start a turn. Pure: the caller looks up whether
 * a thread reply lands in a thread the bot is subscribed to.
 */
export function decideInbound({
  message,
  botUserId,
  respondTo,
  subscribedThread,
}: {
  message: SlackInboundMessage;
  botUserId: string;
  respondTo: TriggerRespondTo;
  /** A thread reply in a thread this trigger is subscribed to, with continue_threads on. */
  subscribedThread: boolean;
}): InboundDecision {
  if (hasIgnoredSubtype(message)) {
    return { action: 'ignore', reason: 'ignored_subtype' };
  }
  if (message.userId === botUserId) {
    return { action: 'ignore', reason: 'own_message' };
  }
  // Slack sends app_mention even when the handle only appears inside code; the SDK reads the rendered text.
  const mentionsBot = isBotMention(message.raw, botUserId);
  // Two bots in one thread would otherwise answer each other forever.
  if (sentByBot(message) && !mentionsBot) {
    return { action: 'ignore', reason: 'other_bot' };
  }
  const thread_ref = slackThreadRef(message);

  switch (message.kind) {
    case 'app_mention':
      if (!mentionsBot) {
        return { action: 'ignore', reason: 'not_addressed' };
      }
      return respondTo === 'dm_only'
        ? { action: 'ignore', reason: 'mentions_disabled' }
        : { action: 'respond', reason: 'mention', thread_ref };
    case 'direct_message':
      return respondTo === 'mention'
        ? { action: 'ignore', reason: 'dms_disabled' }
        : { action: 'respond', reason: 'dm', thread_ref };
    case 'thread_reply':
      // Slack also delivers a mention in a thread as `app_mention`; acting on both would start two turns.
      if (mentionsBot) {
        return { action: 'ignore', reason: 'duplicate_of_app_mention' };
      }
      return subscribedThread
        ? { action: 'respond', reason: 'thread_reply', thread_ref }
        : { action: 'ignore', reason: 'not_addressed' };
  }
}
