import { formatSlackUser, slackMrkdwnToMarkdown } from '@chat-adapter/slack/format';
import type { WebClient } from '@slack/web-api';
import {
  extractErrorLogFields,
  type ChannelDestination,
  type ChannelDownload,
  type ChannelMessagesPage,
  type IChannelAdapter,
} from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import type { ChannelRecord, IChannelStore } from '../../db/channelStore';
import type { ISecretStore } from '../../db/secretStore';
import { downloadSlackFile, slackBotUserId, slackUserName, slackWebClient } from './api';
import { slackAttachments, slackSender, type SlackFile } from './inbound';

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

/** The fields read from a thread or history message, which the Slack SDK types separately per method. */
interface SlackMessage {
  ts: string;
  user?: string | undefined;
  /** Set on integration posts; the SDK's thread reply type leaves it out. */
  username?: string | undefined;
  bot_id?: string | undefined;
  text?: string | undefined;
  files?: SlackFile[] | undefined;
}

function timestamped(messages: Partial<SlackMessage>[] | undefined): SlackMessage[] {
  return (messages ?? []).filter((message): message is SlackMessage => message.ts !== undefined);
}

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
  readonly #secretStore: Pick<ISecretStore, 'getSecretValue'>;
  readonly #logger: Logger;
  readonly #userNames = new Map<string, Promise<string>>();
  #botUserId: Promise<string | undefined> | undefined;
  /** The adapter lives one turn, so the listed destinations do too. */
  #destinations: ChannelDestination[] | undefined;

  constructor({
    channel,
    sessionId,
    channelStore,
    secretStore,
    logger,
  }: {
    channel: ChannelRecord;
    sessionId: string;
    channelStore: Pick<IChannelStore<TTransaction>, 'getChannelSubscription' | 'getOrCreateChannelSubscription'>;
    secretStore: Pick<ISecretStore, 'getSecretValue'>;
    logger: Logger;
  }) {
    this.#channel = channel;
    this.#sessionId = sessionId;
    this.#channelStore = channelStore;
    this.#secretStore = secretStore;
    this.#logger = logger;
  }

  async reply({ thread_ref, markdown }: { thread_ref: string; markdown: string }): Promise<void> {
    const { channel, threadTs } = await this.#followedThread(thread_ref);
    await (
      await this.#slackWrite()
    ).chat.postMessage({
      channel,
      markdown_text: markdown,
      ...(threadTs === '' ? {} : { thread_ts: threadTs }),
    });
  }

  async react({ thread_ref, message_id, emoji }: { thread_ref: string; message_id: string; emoji: string }) {
    const { channel } = await this.#followedThread(thread_ref);
    await (await this.#slackWrite()).reactions.add({ channel, timestamp: message_id, name: emoji });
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
          files: slackAttachments(message.files),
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
      const page = await (
        await this.#slack()
      ).users.conversations({
        types: 'public_channel,private_channel',
        exclude_archived: true,
        limit: SLACK_MAX_PAGE_SIZE,
        ...(cursor === undefined ? {} : { cursor }),
      });
      destinations.push(
        ...(page.channels ?? []).flatMap(({ id, name }) =>
          id === undefined || name === undefined ? [] : [{ id, name: `#${name}` }],
        ),
      );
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
    const posted = await (await this.#slackWrite()).chat.postMessage({ channel: destination, markdown_text: markdown });
    if (posted.ts === undefined) {
      throw new Error('Slack did not return the posted message.');
    }
    const thread_ref = `slack:${posted.channel ?? destination}:${posted.ts}`;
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

  async *downloadAttachments({
    thread_ref,
    file_ids,
  }: {
    thread_ref: string;
    file_ids: string[];
  }): AsyncIterable<ChannelDownload> {
    const { channel, threadTs } = await this.#followedThread(thread_ref);
    const download = async (fileId: string): Promise<ChannelDownload> => {
      try {
        return await downloadSlackFile({ botToken: await this.#botToken(), fileId, channel, threadTs });
      } catch (error) {
        return { id: fileId, error: error instanceof Error ? error.message : String(error) };
      }
    };
    const pending = new Map(file_ids.map(fileId => [fileId, download(fileId)]));
    while (pending.size > 0) {
      const finished = await Promise.race(pending.values());
      pending.delete(finished.id);
      yield finished;
    }
  }

  /** Read for each Slack call: most turns make none, and a long turn picks up a rotated token. */
  #botToken(): Promise<string> {
    return this.#secretStore.getSecretValue({
      tenant_id: this.#channel.tenant_id,
      field: this.#channel.manifest.bot_token,
    });
  }

  async #slack(): Promise<WebClient> {
    return slackWebClient(await this.#botToken());
  }

  /** Sends each call once, so a retry cannot post or react twice. */
  async #slackWrite(): Promise<WebClient> {
    return slackWebClient(await this.#botToken(), { retries: 0 });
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
    this.#botUserId ??= this.#botToken()
      .then(slackBotUserId)
      .catch((error: unknown) => {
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
      const page = await (
        await this.#slack()
      ).conversations.replies({
        channel,
        ts: threadTs,
        limit: SLACK_MAX_PAGE_SIZE,
        inclusive: false,
        ...(before === undefined ? {} : { latest: before }),
        ...(cursor === undefined ? {} : { cursor }),
      });
      // Slack repeats the thread's parent on every page.
      const fresh = timestamped(page.messages).filter(
        message => !seen.has(message.ts) && (before === undefined || message.ts < before),
      );
      fresh.forEach(message => seen.add(message.ts));
      kept = [...kept, ...fresh].slice(-(limit + 1));
      const next = page.response_metadata?.next_cursor;
      cursor = next === undefined || next === '' ? undefined : next;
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
    const { messages, has_more } = await (
      await this.#slack()
    ).conversations.history({
      channel,
      limit,
      inclusive: false,
      ...(before === undefined ? {} : { latest: before }),
    });
    const oldestFirst = timestamped(messages).toReversed();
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
    const name = this.#botToken()
      .then(botToken => slackUserName({ botToken, userId }))
      .catch((error: unknown) => {
        this.#logger.warn('Slack: could not look up a thread author', { ...extractErrorLogFields(error) });
        return userId;
      });
    this.#userNames.set(userId, name);
    return name;
  }
}
