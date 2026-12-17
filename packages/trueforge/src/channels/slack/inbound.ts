import { slackMrkdwnToMarkdown } from '@chat-adapter/slack/format';
import { isBotMention, SlackWebhookVerificationError, verifySlackSignature } from '@chat-adapter/slack/webhook';
import { z } from 'zod';
import type { InboundMessage, InboundRespondReason } from './gate';

/** Message subtypes that carry a new message; edits, deletions and channel notices are not conversation. */
const CONVERSATION_SUBTYPES = new Set(['bot_message', 'file_share', 'thread_broadcast']);

const SlackEventCallbackSchema = z.looseObject({
  type: z.literal('event_callback'),
  /** The bot user the event is delivered for. */
  authorizations: z.array(z.looseObject({ user_id: z.string() })).optional(),
  event: z.looseObject({
    type: z.enum(['app_mention', 'message']),
    channel: z.string(),
    channel_type: z.string().optional(),
    ts: z.string(),
    thread_ts: z.string().optional(),
    user: z.string().optional(),
    username: z.string().optional(),
    bot_id: z.string().optional(),
    subtype: z.string().optional(),
    text: z.string().optional(),
  }),
});

/** Who posted a Slack message: a Slack user, or an integration that posts without one. */
export type SlackSender = { type: 'user'; user_id: string } | { type: 'integration'; name: string };

/**
 * Reads who posted a Slack message from Slack's three sender fields:
 * - `user` is a Slack user id. People post as a user, and so do apps, through their bot user.
 * - `username` is set only when there is no user: integrations such as incoming webhooks and Workflow Builder post
 *   without one, under a display name they choose, e.g. "Deploy Bot".
 * - `bot_id` identifies the integration, and names it when it chose no display name.
 */
export function slackSender(message: {
  user?: string | undefined;
  username?: string | undefined;
  bot_id?: string | undefined;
}): SlackSender {
  if (message.user !== undefined) {
    return { type: 'user', user_id: message.user };
  }
  return { type: 'integration', name: message.username ?? message.bot_id ?? 'unknown' };
}

/** One Slack message for the gate. */
export interface SlackInboundEvent {
  message: InboundMessage;
  messageId: string;
  /** `slack:<channel>:<thread_ts>`; a DM outside a Slack thread is one thread with an empty ts. */
  threadRef: string;
  sender: SlackSender;
  /** The text as Markdown; mentions stay as user ids. */
  text: string;
  /** The agent's Slack user id (`U…`, not Slack's `bot_id`), which marks its own messages in a thread. */
  botUserId: string | undefined;
}

/** Checks the request was signed with the channel's signing secret, without calling Slack. */
export async function isSignedSlackRequest({
  body,
  headers,
  signingSecret,
}: {
  body: string;
  headers: Headers;
  signingSecret: string;
}): Promise<boolean> {
  try {
    await verifySlackSignature(body, headers, { signingSecret });
    return true;
  } catch (error) {
    if (error instanceof SlackWebhookVerificationError) {
      return false;
    }
    throw error;
  }
}

/** The message in a verified Events API payload, or undefined when it is not a new message from someone else. */
export function slackInboundEvent(payload: unknown): SlackInboundEvent | undefined {
  const parsed = SlackEventCallbackSchema.safeParse(payload);
  if (!parsed.success) {
    return undefined;
  }
  const { event, authorizations } = parsed.data;
  const botUserId = authorizations?.[0]?.user_id;
  const sender = slackSender(event);
  const isConversation = event.subtype === undefined || CONVERSATION_SUBTYPES.has(event.subtype);
  const isOwnMessage = sender.type === 'user' && sender.user_id === botUserId;
  if (!isConversation || isOwnMessage) {
    return undefined;
  }
  const isDirectMessage = event.channel_type === 'im';
  const threadTs = event.thread_ts ?? (isDirectMessage ? '' : event.ts);
  return {
    message: {
      // Slack sends no app_mention for DMs, so a DM stays a DM even when it mentions the bot.
      route: isDirectMessage ? 'direct_message' : event.type,
      mentionsBot: event.type === 'app_mention' || (botUserId !== undefined && isBotMention(event, botUserId)),
      fromBot: event.bot_id !== undefined || event.subtype === 'bot_message',
      isThreadReply: event.thread_ts !== undefined && event.thread_ts !== event.ts,
    },
    messageId: event.ts,
    threadRef: `slack:${event.channel}:${threadTs}`,
    sender,
    text: slackMrkdwnToMarkdown(event.text ?? ''),
    botUserId,
  };
}

const REASON_LABELS: Record<InboundRespondReason, string> = {
  mention: 'mentioned you',
  dm: 'direct message',
  thread_reply: 'thread you follow',
};

/** Strips brackets and line breaks from a display name, so it cannot close the `[From: …]` line or start a fake one. */
function headerSafe(value: string): string {
  return value.replace(/[[\]\r\n]+/g, ' ').trim();
}

/** Turns `[From:` at the start of a message line into `(From:`, so text the person typed cannot pass for the system line. */
function withoutLookalikeHeaders(text: string): string {
  return text.replace(/^(\s*)\[(from:)/gim, '$1($2');
}

/** The turn input: a system-written `[From: …]` line naming the sender, thread and message, then the message text. */
export function slackTurnContent({
  speaker,
  inbound,
  reason,
}: {
  speaker: string;
  inbound: SlackInboundEvent;
  reason: InboundRespondReason;
}): string {
  const conversation = inbound.message.route === 'direct_message' ? 'a Slack DM' : 'a Slack channel';
  const header = `[From: ${headerSafe(speaker)} in ${conversation}, thread ${inbound.threadRef}, message ${inbound.messageId}, ${REASON_LABELS[reason]}]`;
  return `${header}\n${withoutLookalikeHeaders(inbound.text)}`;
}
