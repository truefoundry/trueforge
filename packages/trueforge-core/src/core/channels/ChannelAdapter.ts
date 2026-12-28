import type { ChannelDestination, ChannelMessagesPage } from '../capabilities/builtins/ChannelTools';

/** A downloaded attachment, ready to place in the sandbox. */
export interface ChannelDownloadedFile {
  id: string;
  filename: string;
  mime: string;
  content: Buffer;
}

/** Acts in the agent's chat channel, such as its Slack app. A new platform adds an implementation, not new tools. */
export interface IChannelAdapter {
  reply(input: { thread_ref: string; markdown: string }): Promise<void>;
  react(input: { thread_ref: string; message_id: string; emoji: string }): Promise<void>;
  fetchMessages(input: {
    thread_ref: string;
    before?: string | undefined;
    limit: number;
  }): Promise<ChannelMessagesPage>;
  listDestinations(): Promise<ChannelDestination[]>;
  /** Starts a new thread with the message. */
  startThread(input: { destination: string; markdown: string }): Promise<{ thread_ref: string }>;
  /** Downloads the named files from a followed thread. The ids come from the turn or fetch_messages. */
  downloadAttachments(input: { thread_ref: string; file_ids: string[] }): Promise<ChannelDownloadedFile[]>;
}
