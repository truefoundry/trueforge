/** How the message reached the bot: a DM, an `app_mention` event, or a plain channel message. */
export type InboundRoute = 'direct_message' | 'app_mention' | 'message';

/** What the gate needs from one inbound Slack message. */
export interface InboundMessage {
  route: InboundRoute;
  /** The message @mentions this bot outside code. */
  mentionsBot: boolean;
  /** Sent by a bot or an integration rather than a person. */
  fromBot: boolean;
  /** A reply inside a Slack thread rather than a top-level message. */
  isThreadReply: boolean;
}

export type InboundRespondReason = 'mention' | 'dm' | 'thread_reply';

export type InboundDecision =
  | { action: 'respond'; reason: InboundRespondReason }
  | {
      action: 'ignore';
      reason:
        | 'other_bot'
        | 'duplicate_of_app_mention'
        | 'conversation_not_continued'
        | 'thread_not_subscribed'
        | 'not_addressed';
    };

/**
 * Decides whether an inbound Slack message should start a conversation turn:
 * - Messages from other bots are ignored unless they mention this bot, so two bots never answer each other forever.
 * - DMs and mentions get a reply. Slack sends each mention twice (as `app_mention` and as `message`); only the
 *   `app_mention` copy counts.
 * - Unmentioned thread replies get a reply only when the channel continues conversations and is subscribed to the thread.
 */
export function decideInbound({
  message,
  continuesConversation,
  subscribedThread,
}: {
  message: InboundMessage;
  continuesConversation: boolean;
  subscribedThread: boolean;
}): InboundDecision {
  if (message.fromBot && !message.mentionsBot) {
    return { action: 'ignore', reason: 'other_bot' };
  }
  if (message.route === 'direct_message') {
    return { action: 'respond', reason: 'dm' };
  }
  if (message.route === 'app_mention') {
    return { action: 'respond', reason: 'mention' };
  }
  if (message.mentionsBot) {
    return { action: 'ignore', reason: 'duplicate_of_app_mention' };
  }
  if (!message.isThreadReply) {
    return { action: 'ignore', reason: 'not_addressed' };
  }
  if (!continuesConversation) {
    return { action: 'ignore', reason: 'conversation_not_continued' };
  }
  return subscribedThread
    ? { action: 'respond', reason: 'thread_reply' }
    : { action: 'ignore', reason: 'thread_not_subscribed' };
}
