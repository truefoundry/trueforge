import {
  assertSlackOk,
  callSlackApi,
  fetchSlackThreadReplies,
  postSlackMessage,
  uploadSlackFiles,
  type SlackApiOptions,
} from '@chat-adapter/slack/api';
import { z } from 'zod';

const SLACK_API_TIMEOUT_MS = 10_000;

const SlackAuthTestResponseSchema = z.object({
  user_id: z.string().min(1),
  team_id: z.string().min(1),
  bot_id: z.string().min(1),
});
const SlackBotsInfoResponseSchema = z.object({
  bot: z.object({ app_id: z.string().min(1) }),
});
const SlackUsersInfoResponseSchema = z.object({
  user: z.object({
    name: z.string().min(1),
    profile: z.object({ display_name: z.string().optional(), real_name: z.string().optional() }).optional(),
  }),
});
const SlackThreadMessageSchema = z.looseObject({
  ts: z.string().min(1),
  user: z.string().optional(),
  bot_id: z.string().optional(),
  text: z.string().optional(),
  bot_profile: z.looseObject({ name: z.string().optional() }).optional(),
});
/**
 * Zero-width and other format characters. Slack display names can carry them (e.g. `hary.\u200Bahuja`),
 * which the model drops when it writes `@name`, so the name would never match.
 */
const INVISIBLE_CHARACTERS = /\p{Cf}/gu;
/** Slack's limit for `markdown_text`; longer replies go up as a Markdown file. */
const MARKDOWN_TEXT_LIMIT = 12_000;
const LONG_REPLY_FILENAME = 'reply.md';
const LONG_REPLY_COMMENT = 'The full reply is in the attached file.';
const LONG_POST_PREAMBLE = 'The full message is in the file in this thread.';
const SLACK_CHANNEL_ID = /^[CGD][A-Z0-9]{8,}$/;
const CHANNEL_LIST_PAGE_SIZE = 1000;
/** Bounds one name lookup to 20,000 channels. */
const MAX_CHANNEL_LIST_PAGES = 20;
const SlackChannelListResponseSchema = z.looseObject({
  channels: z.array(z.looseObject({ id: z.string().min(1), name: z.string() })).default([]),
  response_metadata: z.looseObject({ next_cursor: z.string().optional() }).optional(),
});
const THREAD_PAGE_SIZE = 200;
/** Bounds one read to 5,000 replies; threads that long are not expected. */
const MAX_THREAD_PAGES = 25;

/** One message from `conversations.replies`, as much of it as the thread tools read. */
export type SlackThreadMessage = z.infer<typeof SlackThreadMessageSchema>;

/** Who a bot token belongs to, as reported by Slack. */
export interface SlackBotIdentity {
  app_id: string;
  bot_user_id: string;
  team_id: string;
}

export type VerifySlackBotToken = (botToken: string) => Promise<SlackBotIdentity>;

/** The SDK's API helpers have no timeout of their own. */
function slackApiOptions(botToken: string): SlackApiOptions {
  return {
    token: botToken,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(SLACK_API_TIMEOUT_MS) }),
  };
}

/**
 * Resolves the bot user, workspace and app behind a bot token: `auth.test`, then `bots.info`
 * (needs the `users:read` scope) for the app id. Slack failures throw the SDK's `SlackApiError`.
 */
export const verifySlackBotToken: VerifySlackBotToken = async botToken => {
  const options = slackApiOptions(botToken);
  const authResponse = await callSlackApi('auth.test', {}, options);
  assertSlackOk('auth.test', authResponse);
  const auth = SlackAuthTestResponseSchema.parse(authResponse);
  const botResponse = await callSlackApi('bots.info', { bot: auth.bot_id }, options);
  assertSlackOk('bots.info', botResponse);
  const bot = SlackBotsInfoResponseSchema.parse(botResponse);
  return { app_id: bot.bot.app_id, bot_user_id: auth.user_id, team_id: auth.team_id };
};

/** A user's name as Slack shows it: display name, then real name, then handle. Needs `users:read`. */
export async function fetchSlackUserName({ botToken, userId }: { botToken: string; userId: string }): Promise<string> {
  const response = await callSlackApi('users.info', { user: userId }, slackApiOptions(botToken));
  assertSlackOk('users.info', response);
  const { user } = SlackUsersInfoResponseSchema.parse(response);
  // Slack sends unset profile names as "".
  const names = [user.profile?.display_name, user.profile?.real_name].map(name =>
    name?.replace(INVISIBLE_CHARACTERS, ''),
  );
  return names.find(name => name !== undefined && name !== '') ?? user.name;
}

/**
 * The latest `limit` messages of a thread posted before `before` (exclusive), oldest first, from
 * `conversations.replies` (needs the matching `*:history` scope). Slack pages oldest first, so
 * this reads to the end and keeps the tail.
 */
export async function fetchSlackThreadMessages({
  botToken,
  channel,
  threadTs,
  before,
  limit,
}: {
  botToken: string;
  channel: string;
  threadTs: string;
  before: string | undefined;
  limit: number;
}): Promise<{ messages: SlackThreadMessage[]; hasMore: boolean }> {
  const tail: SlackThreadMessage[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_THREAD_PAGES; page += 1) {
    const result = await fetchSlackThreadReplies({
      ...slackApiOptions(botToken),
      channel,
      ts: threadTs,
      limit: THREAD_PAGE_SIZE,
      ...(before === undefined ? {} : { latest: before }),
      ...(cursor === undefined ? {} : { cursor }),
    });
    for (const raw of result.messages) {
      const parsed = SlackThreadMessageSchema.safeParse(raw);
      if (parsed.success) {
        tail.push(parsed.data);
      }
    }
    // One extra message is kept to tell whether older ones remain.
    tail.splice(0, Math.max(0, tail.length - (limit + 1)));
    cursor = result.nextCursor;
    if (cursor === undefined || cursor === '') {
      break;
    }
  }
  return { messages: tail.slice(-limit), hasMore: tail.length > limit };
}

/**
 * Posts Markdown as the bot into a thread. Past Slack's `markdown_text` limit the reply is uploaded
 * whole as a Markdown file (needs `files:write`) rather than cut.
 */
export async function postSlackThreadReply({
  botToken,
  channel,
  threadTs,
  markdown,
}: {
  botToken: string;
  channel: string;
  threadTs: string;
  markdown: string;
}): Promise<void> {
  const options = slackApiOptions(botToken);
  if (markdown.length <= MARKDOWN_TEXT_LIMIT) {
    await postSlackMessage({ ...options, channel, threadTs, markdownText: markdown });
    return;
  }
  await uploadSlackFiles([{ data: new TextEncoder().encode(markdown), filename: LONG_REPLY_FILENAME }], {
    ...options,
    channelId: channel,
    threadTs,
    initialComment: LONG_REPLY_COMMENT,
  });
}

/**
 * A channel's id from `C0…`, `#name` or `name`. Names are looked up with `conversations.list`
 * (needs `channels:read`, and `groups:read` for private channels the bot is in).
 */
export async function resolveSlackChannelId({
  botToken,
  channel,
}: {
  botToken: string;
  channel: string;
}): Promise<string> {
  const trimmed = channel.trim();
  if (SLACK_CHANNEL_ID.test(trimmed)) {
    return trimmed;
  }
  const name = trimmed.replace(/^#/, '').toLowerCase();
  const options = slackApiOptions(botToken);
  let cursor: string | undefined;
  for (let page = 0; page < MAX_CHANNEL_LIST_PAGES; page += 1) {
    const response = await callSlackApi(
      'conversations.list',
      {
        types: 'public_channel,private_channel',
        exclude_archived: true,
        limit: CHANNEL_LIST_PAGE_SIZE,
        ...(cursor === undefined ? {} : { cursor }),
      },
      options,
    );
    assertSlackOk('conversations.list', response);
    const parsed = SlackChannelListResponseSchema.parse(response);
    const match = parsed.channels.find(candidate => candidate.name.toLowerCase() === name);
    if (match !== undefined) {
      return match.id;
    }
    cursor = parsed.response_metadata?.next_cursor;
    if (cursor === undefined || cursor === '') {
      break;
    }
  }
  throw new Error(`No channel named #${name} that the bot can see.`);
}

/**
 * Posts Markdown as the bot as a new top-level message, which starts a thread; returns its ts.
 * Past the `markdown_text` limit, a short message starts the thread and the full text goes in it as a file.
 */
export async function postSlackChannelMessage({
  botToken,
  channel,
  markdown,
}: {
  botToken: string;
  channel: string;
  markdown: string;
}): Promise<string> {
  const options = slackApiOptions(botToken);
  const long = markdown.length > MARKDOWN_TEXT_LIMIT;
  const posted = await postSlackMessage({ ...options, channel, markdownText: long ? LONG_POST_PREAMBLE : markdown });
  if (long) {
    await uploadSlackFiles([{ data: new TextEncoder().encode(markdown), filename: LONG_REPLY_FILENAME }], {
      ...options,
      channelId: channel,
      threadTs: posted.id,
    });
  }
  return posted.id;
}

/** Adds an emoji reaction to a message (needs `reactions:write`); reacting twice is not an error. */
export async function addSlackReaction({
  botToken,
  channel,
  ts,
  emoji,
}: {
  botToken: string;
  channel: string;
  ts: string;
  emoji: string;
}): Promise<void> {
  const response = await callSlackApi(
    'reactions.add',
    { channel, timestamp: ts, name: emoji },
    slackApiOptions(botToken),
  );
  if (response.error === 'already_reacted') {
    return;
  }
  assertSlackOk('reactions.add', response);
}

/**
 * Sets the "is thinking" status line under a thread (`assistant.threads.setStatus`, needs
 * `assistant:write` and Slack's AI app features). An empty status clears it; posting a reply also clears it.
 */
export async function setSlackThreadStatus({
  botToken,
  channel,
  threadTs,
  status,
}: {
  botToken: string;
  channel: string;
  threadTs: string;
  status: string;
}): Promise<void> {
  const response = await callSlackApi(
    'assistant.threads.setStatus',
    { channel_id: channel, thread_ts: threadTs, status },
    slackApiOptions(botToken),
  );
  assertSlackOk('assistant.threads.setStatus', response);
}

/** Posts plain text as the bot into a thread. */
export async function postSlackThreadMessage({
  botToken,
  channel,
  threadTs,
  text,
}: {
  botToken: string;
  channel: string;
  threadTs: string;
  text: string;
}): Promise<void> {
  await postSlackMessage({ ...slackApiOptions(botToken), channel, threadTs, text });
}
