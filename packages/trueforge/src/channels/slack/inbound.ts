import { slackMrkdwnToMarkdown } from '@chat-adapter/slack/format';
import { isBotMention, SlackWebhookVerificationError, verifySlackSignature } from '@chat-adapter/slack/webhook';
import { z } from 'zod';
import type { InboundMessage, InboundRespondReason } from './gate';
import { slackThreadRef } from './slackThreadRef';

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
    /** Display name of a bot message, which may have no user. */
    username: z.string().optional(),
    bot_id: z.string().optional(),
    subtype: z.string().optional(),
    text: z.string().optional(),
  }),
});

/** One Slack message for the gate. */
export interface SlackInboundEvent {
  message: InboundMessage;
  messageId: string;
  /** `slack:<team>:<channel>:<thread_ts>`; a DM outside a Slack thread is one thread with an empty ts. */
  threadRef: string;
  /** A Slack user id, or only a name for a bot message without a user. */
  author: { user_id: string } | { name: string };
  /** The text as Markdown; mentions stay as user ids. */
  text: string;
  /** The bot user the event was delivered to, which marks the agent's own messages in a thread. */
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
export function slackInboundEvent({
  payload,
  teamId,
}: {
  payload: unknown;
  teamId: string;
}): SlackInboundEvent | undefined {
  const parsed = SlackEventCallbackSchema.safeParse(payload);
  if (!parsed.success) {
    return undefined;
  }
  const { event, authorizations } = parsed.data;
  const botUserId = authorizations?.[0]?.user_id;
  const isConversation = event.subtype === undefined || CONVERSATION_SUBTYPES.has(event.subtype);
  if (!isConversation || (botUserId !== undefined && event.user === botUserId)) {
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
    threadRef: slackThreadRef({ teamId, channel: event.channel, threadTs }),
    author: event.user === undefined ? { name: event.username ?? event.bot_id ?? 'unknown' } : { user_id: event.user },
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

/** The turn input: a system-written `[From: …]` line naming the sender and thread, then the message text. */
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
  const header = `[From: ${headerSafe(speaker)} in ${conversation}, thread ${inbound.threadRef}, ${REASON_LABELS[reason]}]`;
  return `${header}\n${inbound.text}`;
}
