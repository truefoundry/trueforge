import { assertSlackOk, callSlackApi, fetchSlackThreadReplies, postSlackMessage } from '@chat-adapter/slack/api';
import { slackMrkdwnToMarkdown } from '@chat-adapter/slack/format';
import { extractErrorLogFields, type ChannelThreadPage } from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import { z } from 'zod';
import type { ChannelTurnClient } from '../channelTurns';
import { slackApiOptions, slackUserName } from './api';
import { parseSlackThreadRef } from './slackThreadRef';

/** Slack's largest page; a thread is read to its end to return its newest messages. */
const SLACK_MAX_PAGE_SIZE = 1000;

const SlackMessageSchema = z.looseObject({
  ts: z.string(),
  user: z.string().optional(),
  /** Display name of a bot message, which may have no user. */
  username: z.string().optional(),
  bot_id: z.string().optional(),
  text: z.string().optional(),
});
type SlackMessage = z.infer<typeof SlackMessageSchema>;

const SlackHistoryResponseSchema = z.looseObject({
  messages: z.array(SlackMessageSchema).default([]),
  has_more: z.boolean().optional(),
});

/** The newest messages of a thread, oldest first, and the cursor to read older ones. */
interface SlackMessagePage {
  messages: SlackMessage[];
  before: string | undefined;
}

/** A Slack channel acting for one turn with the channel's bot token. */
export class SlackChannelClient implements ChannelTurnClient {
  readonly name: string;
  readonly #botToken: string;
  readonly #botUserId: string | undefined;
  readonly #logger: Logger;
  readonly #postedThreads = new Set<string>();
  readonly #userNames = new Map<string, Promise<string>>();

  constructor({
    name,
    botToken,
    botUserId,
    logger,
  }: {
    name: string;
    botToken: string;
    botUserId: string | undefined;
    logger: Logger;
  }) {
    this.name = name;
    this.#botToken = botToken;
    this.#botUserId = botUserId;
    this.#logger = logger;
  }

  async postInThread({ thread_ref, markdown }: { thread_ref: string; markdown: string }): Promise<void> {
    const { channel, threadTs } = parseSlackThreadRef(thread_ref);
    await postSlackMessage({
      ...slackApiOptions(this.#botToken),
      channel,
      markdownText: markdown,
      ...(threadTs === '' ? {} : { threadTs }),
    });
    this.#postedThreads.add(thread_ref);
  }

  postedIn(threadRef: string): boolean {
    return this.#postedThreads.has(threadRef);
  }

  async react({ thread_ref, message_id, emoji }: { thread_ref: string; message_id: string; emoji: string }) {
    const { channel } = parseSlackThreadRef(thread_ref);
    const response = await callSlackApi(
      'reactions.add',
      { channel, timestamp: message_id, name: emoji },
      slackApiOptions(this.#botToken),
    );
    assertSlackOk('reactions.add', response);
  }

  /** Best effort: Slack clears the status when the bot posts, and a DM outside a thread has none. */
  async setStatus({ thread_ref, text }: { thread_ref: string; text: string }): Promise<void> {
    const { channel, threadTs } = parseSlackThreadRef(thread_ref);
    if (threadTs === '') {
      return;
    }
    try {
      const response = await callSlackApi(
        'assistant.threads.setStatus',
        { channel_id: channel, thread_ts: threadTs, status: text },
        slackApiOptions(this.#botToken),
      );
      assertSlackOk('assistant.threads.setStatus', response);
    } catch (error) {
      this.#logger.warn('Slack: could not set the thread status', { thread_ref, ...extractErrorLogFields(error) });
    }
  }

  async fetchThread({
    thread_ref,
    before,
    limit,
  }: {
    thread_ref: string;
    before?: string | undefined;
    limit: number;
  }): Promise<ChannelThreadPage> {
    const { channel, threadTs } = parseSlackThreadRef(thread_ref);
    const page =
      threadTs === ''
        ? await this.#directMessages({ channel, before, limit })
        : await this.#threadReplies({ channel, threadTs, before, limit });
    return {
      messages: await Promise.all(
        page.messages.map(async message => ({
          id: message.ts,
          author: await this.#authorName(message),
          text: slackMrkdwnToMarkdown(message.text ?? ''),
          from_agent: message.user !== undefined && message.user === this.#botUserId,
        })),
      ),
      before: page.before,
    };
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
    if (message.user === undefined) {
      return Promise.resolve(message.username ?? message.bot_id ?? 'unknown');
    }
    const userId = message.user;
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
