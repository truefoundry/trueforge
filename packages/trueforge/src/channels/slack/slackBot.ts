import { createSlackAdapter } from '@chat-adapter/slack';
import { createMemoryState } from '@chat-adapter/state-memory';
import { extractErrorLogFields } from '@truefoundry/trueforge-core/core';
import { Chat, type Logger as ChatLogger, type Message } from 'chat';
import type { Logger } from 'winston';
import type { ChannelRecord } from '../../db/channelStore';
import type { InboundMessage, InboundRoute } from './gate';

/** Called for each message Slack delivers to a channel, after the webhook has been acknowledged. */
export type HandleInboundMessage = (input: {
  message: InboundMessage;
  messageId: string;
  threadId: string;
}) => Promise<void>;

/** Verifies and parses one Slack webhook request for a channel and dispatches its message. */
export type HandleSlackWebhook = (input: {
  request: Request;
  channel: ChannelRecord;
  onMessage: HandleInboundMessage;
  logger: Logger;
}) => Promise<Response>;

function toChatLogger(logger: Logger): ChatLogger {
  return {
    child: prefix => toChatLogger(logger.child({ module: `chat-sdk:${prefix}` })),
    debug: (message, ...args) => logger.debug(message, { args }),
    info: (message, ...args) => logger.info(message, { args }),
    warn: (message, ...args) => logger.warn(message, { args }),
    error: (message, ...args) => logger.error(message, { args }),
  };
}

function toInboundMessage({ message, route }: { message: Message; route: InboundRoute }): InboundMessage {
  return {
    route,
    isMention: message.isMention ?? false,
    fromBot: message.author.isBot === true,
    event: message.raw,
  };
}

/**
 * Builds a Chat SDK bot for the channel's Slack app and hands it the request. The SDK checks the signature
 * (401 on mismatch), acknowledges Slack, and calls `onMessage` afterwards; it drops the bot's own messages.
 *
 * Note: the adapter is built per request, so `initialize()` calls Slack's `auth.test` on every webhook.
 * TODO: cache it per channel if latency or Slack rate limits become an issue.
 */
export const handleSlackWebhook: HandleSlackWebhook = async ({ request, channel, onMessage, logger }) => {
  const chatLogger = toChatLogger(logger.child({ module: 'chat-sdk' }));
  const bot = new Chat({
    userName: channel.agent_name,
    adapters: {
      slack: createSlackAdapter({
        signingSecret: channel.manifest.signing_secret,
        botToken: channel.manifest.bot_token,
        logger: chatLogger,
      }),
    },
    state: createMemoryState(),
    logger: chatLogger,
  });
  const dispatch = (route: InboundRoute) => async (_thread: unknown, message: Message) => {
    await onMessage({
      message: toInboundMessage({ message, route }),
      messageId: message.id,
      threadId: message.threadId,
    });
  };
  bot.onDirectMessage(dispatch('direct_message'));
  bot.onNewMention(dispatch('mention'));
  bot.onNewMessage(dispatch('other'));
  return await bot.webhooks.slack(request, {
    waitUntil: task => {
      task.catch((error: unknown) => {
        logger.error('Slack: message handling failed', { channel_id: channel.id, ...extractErrorLogFields(error) });
      });
    },
  });
};
