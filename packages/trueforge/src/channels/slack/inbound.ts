import { slackMrkdwnToMarkdown } from '@chat-adapter/slack/format';
import { isBotMention, SlackWebhookVerificationError, verifySlackSignature } from '@chat-adapter/slack/webhook';
import type { ChannelAttachment } from '@truefoundry/trueforge-core/core';
import { z } from 'zod';
import type { InboundMessage, InboundRespondReason } from './gate';

// Reads Slack messages and webhook requests, and writes the turn input, without calling Slack. Calls belong in `api.ts`.

/** Message subtypes that carry a new message; edits, deletions and channel notices are not conversation. */
const CONVERSATION_SUBTYPES = new Set(['bot_message', 'file_share', 'thread_broadcast']);

/** The fields read from a message's files, in Web API responses and inbound events. */
const SlackFileSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  mimetype: z.string().optional(),
  size: z.number().nonnegative().optional(),
  /** `tombstone` once the file is deleted. */
  mode: z.string().optional(),
});

export type SlackFile = z.infer<typeof SlackFileSchema>;

const SlackEventCallbackSchema = z.looseObject({
  type: z.literal('event_callback'),
  /** The app the event is delivered for. */
  api_app_id: z.string().optional(),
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
    /** The app that posted the message, also when it posted as a person with their token. */
    app_id: z.string().optional(),
    bot_profile: z.looseObject({ app_id: z.string().optional() }).optional(),
    subtype: z.string().optional(),
    text: z.string().optional(),
    files: z.array(SlackFileSchema).optional(),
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

/** The files on a Slack message, leaving out deleted ones. */
export function slackAttachments(files: SlackFile[] | undefined): ChannelAttachment[] {
  return (files ?? []).flatMap(({ id, name, mimetype, size, mode }) =>
    id === undefined || mode === 'tombstone'
      ? []
      : [{ id, name: name ?? id, mime: mimetype ?? 'application/octet-stream', size: size ?? 0 }],
  );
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
  /** Files on the message. Empty when it has none. */
  files: ChannelAttachment[];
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

/**
 * The message in a verified Events API payload, or undefined when it is not a new message from someone else.
 * A message posted through this app counts as its own even when it went out as a person: Slack's MCP server stamps
 * such posts with "Sent using @app", and answering that mention would loop.
 */
export function slackInboundEvent(payload: unknown): SlackInboundEvent | undefined {
  const parsed = SlackEventCallbackSchema.safeParse(payload);
  if (!parsed.success) {
    return undefined;
  }
  const { event, authorizations, api_app_id: appId } = parsed.data;
  const botUserId = authorizations?.[0]?.user_id;
  const sender = slackSender(event);
  const isConversation = event.subtype === undefined || CONVERSATION_SUBTYPES.has(event.subtype);
  const isOwnMessage = sender.type === 'user' && sender.user_id === botUserId;
  const isPostedThroughThisApp = appId !== undefined && (event.app_id === appId || event.bot_profile?.app_id === appId);
  if (!isConversation || isOwnMessage || isPostedThroughThisApp) {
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
    files: slackAttachments(event.files),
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

/** Rewrites lookalike `[From:` / `[Attachments:` lines so sender text cannot pass for a system line. */
function withoutLookalikeHeaders(text: string): string {
  return text.replace(/^(\s*)\[((?:from|attachments):)/gim, '$1($2');
}

function attachmentsLine(files: ChannelAttachment[]): string | undefined {
  if (files.length === 0) {
    return undefined;
  }
  const listed = files.map(file => `${headerSafe(file.id)} ${headerSafe(file.name)} (${file.mime})`).join(', ');
  return `[Attachments: ${listed}]`;
}

/** The turn input: a system-written `[From: …]` line naming the sender, thread and message, then any attachment ids, then the message text. */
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
  const attachments = attachmentsLine(inbound.files);
  return [header, attachments, withoutLookalikeHeaders(inbound.text)].filter(line => line !== undefined).join('\n');
}
