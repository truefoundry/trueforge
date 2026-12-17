/** One message in a channel thread. */
interface ChannelMessage {
  id: string;
  /** The author's name as the channel shows it. */
  author: string;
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

/** One of the agent's channel integrations, such as its Slack app. A new platform adds an implementation, not new tools. */
export interface IChannelClient {
  /** Unique among the agent's channels. */
  readonly name: string;
  postInThread(input: { thread_ref: string; markdown: string }): Promise<void>;
  react(input: { thread_ref: string; message_id: string; emoji: string }): Promise<void>;
  /** A short "working on it" line under the thread; platforms without one ignore it. */
  setStatus(input: { thread_ref: string; text: string }): Promise<void>;
  fetchThread(input: { thread_ref: string; before?: string | undefined; limit: number }): Promise<ChannelThreadPage>;
}

/** The channel message a turn answers. */
export interface ChannelOrigin {
  channel: IChannelClient;
  thread_ref: string;
  message_id: string;
}

/** What a turn can do through the agent's channels. */
export interface ChannelContext {
  channels: readonly IChannelClient[];
  origin: ChannelOrigin;
}
