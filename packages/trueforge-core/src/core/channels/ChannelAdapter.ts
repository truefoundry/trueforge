/** One message in a channel thread. */
interface ChannelMessage {
  id: string;
  /** The author's name as the channel shows it. */
  author: string;
  /** Text that mentions the author in a reply, e.g. `<@U0HARY>` on Slack; absent when they cannot be mentioned. */
  mention?: string | undefined;
  text: string;
  /** Posted by the agent's own bot. */
  from_agent: boolean;
}

/** Newest messages of a thread, oldest first. */
export interface ChannelThreadPage {
  messages: ChannelMessage[];
  /** Pass back as `before` to read older messages; absent when there are none. */
  before?: string | undefined;
}

/** Acts in the agent's chat channel, such as its Slack app. A new platform adds an implementation, not new tools. */
export interface IChannelAdapter {
  reply(input: { thread_ref: string; markdown: string }): Promise<void>;
  react(input: { thread_ref: string; message_id: string; emoji: string }): Promise<void>;
  fetchThread(input: { thread_ref: string; before?: string | undefined; limit: number }): Promise<ChannelThreadPage>;
}
