import { isBotMention, type SlackAppMentionPayload, type SlackDirectMessagePayload } from '@chat-adapter/slack/webhook';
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

/** Events the parser classifies as addressed to an app; everything else arrives as `unsupported`. */
export type SlackInboundMessage = SlackAppMentionPayload | SlackDirectMessagePayload;

export type InboundDecision =
  | { action: 'respond'; reason: 'mention' | 'dm'; thread_ref: string }
  | {
      action: 'ignore';
      reason: 'ignored_subtype' | 'own_message' | 'other_bot' | 'mentions_disabled' | 'dms_disabled' | 'not_addressed';
    };

/** One Slack thread: replies share the root message's `ts`; a top-level message is its own root. */
export function slackThreadRef(message: SlackInboundMessage): string {
  const { teamId, channelId, threadTs } = message.continuation;
  return `slack:${teamId ?? ''}:${channelId}:${threadTs}`;
}

function sentByBot(message: SlackInboundMessage): boolean {
  if (message.kind === 'direct_message') {
    return message.botId !== undefined || message.subtype === 'bot_message';
  }
  return typeof message.raw['bot_id'] === 'string';
}

/** Decides whether an inbound Slack message should start a turn. Pure: no reads or writes. */
export function decideInbound({
  message,
  botUserId,
  respondTo,
}: {
  message: SlackInboundMessage;
  botUserId: string;
  respondTo: TriggerRespondTo;
}): InboundDecision {
  if (message.kind === 'direct_message' && message.subtype !== undefined && IGNORED_SUBTYPES.has(message.subtype)) {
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

  if (message.kind === 'app_mention') {
    if (!mentionsBot) {
      return { action: 'ignore', reason: 'not_addressed' };
    }
    return respondTo === 'dm_only'
      ? { action: 'ignore', reason: 'mentions_disabled' }
      : { action: 'respond', reason: 'mention', thread_ref: slackThreadRef(message) };
  }
  return respondTo === 'mention'
    ? { action: 'ignore', reason: 'dms_disabled' }
    : { action: 'respond', reason: 'dm', thread_ref: slackThreadRef(message) };
}
