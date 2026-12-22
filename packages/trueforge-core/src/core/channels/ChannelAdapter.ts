import type { ChannelDestination, ChannelMessagesPage } from '../capabilities/builtins/ChannelTools';

/** Acts in the agent's chat channel, such as its Slack app. A new platform adds an implementation, not new tools. */
export interface IChannelAdapter {
  /** Whether the conversation follows the threads it starts. */
  readonly selfSubscribe: boolean;
  reply(input: { thread_ref: string; markdown: string }): Promise<void>;
  react(input: { thread_ref: string; message_id: string; emoji: string }): Promise<void>;
  fetchMessages(input: {
    thread_ref: string;
    before?: string | undefined;
    limit: number;
  }): Promise<ChannelMessagesPage>;
  listDestinations(): Promise<ChannelDestination[]>;
  /** Starts a new thread with the message, following it when `selfSubscribe` is on. */
  startThread(input: { destination: string; markdown: string }): Promise<{ thread_ref: string }>;
}
