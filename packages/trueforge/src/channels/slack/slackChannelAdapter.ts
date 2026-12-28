import { assertSlackOk, callSlackApi, fetchSlackThreadReplies, postSlackMessage } from '@chat-adapter/slack/api';
import { formatSlackUser, slackMrkdwnToMarkdown } from '@chat-adapter/slack/format';
import {
  extractErrorLogFields,
  type ChannelDestination,
  type ChannelDownloadedFile,
  type ChannelMessagesPage,
  type IChannelAdapter,
} from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import { z } from 'zod';
import type { ChannelRecord, IChannelStore } from '../../db/channelStore';
import { slackApiOptions, slackBotUserId, slackUserName } from './api';
import { downloadSlackFiles, slackAttachments, SlackFileSchema, slackMessageFiles } from './files';
import { slackSender } from './inbound';

/** Messages per Slack request; a thread is read to its end to return its newest messages. */
const SLACK_MAX_PAGE_SIZE = 50;

/** `slack:<channel>:<thread_ts>`, as built by the webhook; a DM outside a thread has an empty ts. */
const THREAD_REF_PATTERN = /^slack:([^:]+):(.*)$/;

function parseSlackThreadRef(threadRef: string): { channel: string; threadTs: string } {
  const match = THREAD_REF_PATTERN.exec(threadRef);
  const [channel, threadTs] = [match?.[1], match?.[2]];
  if (channel === undefined || threadTs === undefined) {
    throw new Error(`Not a Slack thread ref: ${threadRef}`);
  }
  return { channel, threadTs };
}

const SlackMessageSchema = z.looseObject({
  ts: z.string(),
  user: z.string().optional(),
  username: z.string().optional(),
  bot_id: z.string().optional(),
  text: z.string().optional(),
  files: z.array(SlackFileSchema).optional(),
  file: SlackFileSchema.optional(),
});
type SlackMessage = z.infer<typeof SlackMessageSchema>;

const SlackHistoryResponseSchema = z.looseObject({
  messages: z.array(SlackMessageSchema).default([]),
  has_more: z.boolean().optional(),
});

const SlackConversationsResponseSchema = z.looseObject({
  channels: z.array(z.looseObject({ id: z.string(), name: z.string() })).default([]),
  response_metadata: z.looseObject({ next_cursor: z.string().optional() }).optional(),
});

/** The newest messages of a thread, oldest first, and the cursor to read older ones. */
interface SlackMessagePage {
  messages: SlackMessage[];
  before: string | undefined;
}

/**
 * A Slack channel acting for one session's turn with the channel's bot token. The model names the thread, so it acts
 * only in threads the session follows. It starts threads only in listed destinations, and the session follows them
 * when the manifest's `self_subscribe` is on.
 */
export class SlackChannelAdapter<TTransaction> implements IChannelAdapter {
  readonly #channel: ChannelRecord;
  readonly #sessionId: string;
  readonly #channelStore: Pick<
    IChannelStore<TTransaction>,
    'getChannelSubscription' | 'getOrCreateChannelSubscription'
  >;
  readonly #botToken: string;
  readonly #logger: Logger;
  readonly #userNames = new Map<string, Promise<string>>();
  #botUserId: Promise<string | undefined> | undefined;
  /** The adapter lives one turn, so the listed destinations do too. */
  #destinations: ChannelDestination[] | undefined;

  constructor({
    channel,
    sessionId,
    channelStore,
    logger,
  }: {
    channel: ChannelRecord;
    sessionId: string;
    channelStore: Pick<IChannelStore<TTransaction>, 'getChannelSubscription' | 'getOrCreateChannelSubscription'>;
    logger: Logger;
  }) {
    this.#channel = channel;
    this.#sessionId = sessionId;
    this.#channelStore = channelStore;
    this.#botToken = channel.manifest.bot_token;
    this.#logger = logger;
  }

  async reply({ thread_ref, markdown }: { thread_ref: string; markdown: string }): Promise<void> {
    const { channel, threadTs } = await this.#followedThread(thread_ref);
    await postSlackMessage({
      ...slackApiOptions(this.#botToken),
      channel,
      markdownText: markdown,
      ...(threadTs === '' ? {} : { threadTs }),
    });
  }

  async react({ thread_ref, message_id, emoji }: { thread_ref: string; message_id: string; emoji: string }) {
    const { channel } = await this.#followedThread(thread_ref);
    const response = await callSlackApi(
      'reactions.add',
      { channel, timestamp: message_id, name: emoji },
      slackApiOptions(this.#botToken),
    );
    assertSlackOk('reactions.add', response);
  }

  async fetchMessages({
    thread_ref,
    before,
    limit,
  }: {
    thread_ref: string;
    before?: string | undefined;
    limit: number;
  }): Promise<ChannelMessagesPage> {
    const { channel, threadTs } = await this.#followedThread(thread_ref);
    const page =
      threadTs === ''
        ? await this.#directMessages({ channel, before, limit })
        : await this.#threadReplies({ channel, threadTs, before, limit });
    const botUserId = await this.#ownUserId();
    return {
      messages: await Promise.all(
        page.messages.map(async message => ({
          id: message.ts,
          author: await this.#authorName(message),
          mention: message.user === undefined ? undefined : formatSlackUser(message.user),
          text: slackMrkdwnToMarkdown(message.text ?? ''),
          from_agent: message.user !== undefined && message.user === botUserId,
          files: slackAttachments(slackMessageFiles(message)),
        })),
      ),
      before: page.before,
    };
  }

  /** The channels the bot is a member of; `users.conversations` needs the `channels:read` and `groups:read` scopes. */
  async listDestinations(): Promise<ChannelDestination[]> {
    const destinations: ChannelDestination[] = [];
    let cursor: string | undefined;
    do {
      const response = await callSlackApi(
        'users.conversations',
        {
          types: 'public_channel,private_channel',
          exclude_archived: true,
          limit: SLACK_MAX_PAGE_SIZE,
          ...(cursor === undefined ? {} : { cursor }),
        },
        slackApiOptions(this.#botToken),
      );
      assertSlackOk('users.conversations', response);
      const page = SlackConversationsResponseSchema.parse(response);
      destinations.push(...page.channels.map(channel => ({ id: channel.id, name: `#${channel.name}` })));
      const next = page.response_metadata?.next_cursor;
      // Slack sends an empty cursor on the last page.
      cursor = next === undefined || next === '' ? undefined : next;
    } while (cursor !== undefined);
    this.#destinations = destinations;
    return destinations;
  }

  async startThread({ destination, markdown }: { destination: string; markdown: string }) {
    const listed = this.#destinations ?? (await this.listDestinations());
    if (!listed.some(listedDestination => listedDestination.id === destination)) {
      throw new Error(`${destination} is not a listed destination.`);
    }
    const posted = await postSlackMessage({
      ...slackApiOptions(this.#botToken),
      channel: destination,
      markdownText: markdown,
    });
    const thread_ref = `slack:${posted.channel ?? destination}:${posted.id}`;
    if (this.#channel.manifest.self_subscribe) {
      await this.#channelStore.getOrCreateChannelSubscription({
        tenant_id: this.#channel.tenant_id,
        channel_id: this.#channel.id,
        thread_ref,
        session_id: this.#sessionId,
      });
    }
    return { thread_ref };
  }

  async downloadAttachments({
    thread_ref,
    file_ids,
  }: {
    thread_ref: string;
    file_ids: string[];
  }): Promise<ChannelDownloadedFile[]> {
    const { channel, threadTs } = await this.#followedThread(thread_ref);
    return downloadSlackFiles({ botToken: this.#botToken, fileIds: file_ids, channel, threadTs });
  }

  async #followedThread(threadRef: string): Promise<{ channel: string; threadTs: string }> {
    const parsed = parseSlackThreadRef(threadRef);
    const subscription = await this.#channelStore.getChannelSubscription({
      tenant_id: this.#channel.tenant_id,
      channel_id: this.#channel.id,
      thread_ref: threadRef,
    });
    if (subscription?.session_id !== this.#sessionId) {
      throw new Error(`This conversation does not follow thread ${threadRef}.`);
    }
    return parsed;
  }

  /** Undefined when Slack cannot say, so no message is marked as the agent's. */
  #ownUserId(): Promise<string | undefined> {
    this.#botUserId ??= slackBotUserId(this.#botToken).catch((error: unknown) => {
      this.#logger.warn('Slack: could not look up the bot user', { ...extractErrorLogFields(error) });
      return undefined;
    });
    return this.#botUserId;
  }

  /** Replies come oldest first, so every page is read and the newest `limit` kept. */
  async #threadReplies({
    channel,
    threadTs,
    before,
    limit,
  }: {
    channel: string;
    threadTs: string;
    before: string | undefined;
    limit: number;
  }): Promise<SlackMessagePage> {
    const seen = new Set<string>();
    let kept: SlackMessage[] = [];
    let cursor: string | undefined;
    do {
      const page = await fetchSlackThreadReplies({
        ...slackApiOptions(this.#botToken),
        channel,
        ts: threadTs,
        limit: SLACK_MAX_PAGE_SIZE,
        inclusive: false,
        ...(before === undefined ? {} : { latest: before }),
        ...(cursor === undefined ? {} : { cursor }),
      });
      // Slack repeats the thread's parent on every page.
      const fresh = page.messages
        .map(raw => SlackMessageSchema.parse(raw))
        .filter(message => !seen.has(message.ts) && (before === undefined || message.ts < before));
      fresh.forEach(message => seen.add(message.ts));
      kept = [...kept, ...fresh].slice(-(limit + 1));
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    const messages = kept.slice(-limit);
    return { messages, before: kept.length > limit ? messages[0]?.ts : undefined };
  }

  /** History comes newest first. */
  async #directMessages({
    channel,
    before,
    limit,
  }: {
    channel: string;
    before: string | undefined;
    limit: number;
  }): Promise<SlackMessagePage> {
    const response = await callSlackApi(
      'conversations.history',
      { channel, limit, inclusive: false, ...(before === undefined ? {} : { latest: before }) },
      slackApiOptions(this.#botToken),
    );
    assertSlackOk('conversations.history', response);
    const { messages, has_more } = SlackHistoryResponseSchema.parse(response);
    const oldestFirst = messages.toReversed();
    return { messages: oldestFirst, before: has_more === true ? oldestFirst[0]?.ts : undefined };
  }

  #authorName(message: SlackMessage): Promise<string> {
    const sender = slackSender(message);
    if (sender.type === 'integration') {
      return Promise.resolve(sender.name);
    }
    const userId = sender.user_id;
    const cached = this.#userNames.get(userId);
    if (cached !== undefined) {
      return cached;
    }
    const name = slackUserName({ botToken: this.#botToken, userId }).catch((error: unknown) => {
      this.#logger.warn('Slack: could not look up a thread author', { ...extractErrorLogFields(error) });
      return userId;
    });
    this.#userNames.set(userId, name);
    return name;
  }
}
