import type { ChannelDestination, ChannelMessagesPage } from '../capabilities/builtins/ChannelTools';
import type { ApprovalAutoResponse } from '../mcp/ToolSet';

/** A channel cannot show an approval request, so calls that need one are denied. */
export const CHANNEL_APPROVAL_AUTO_RESPONSE: ApprovalAutoResponse = {
  status: 'deny',
  reason:
    'This tool needs human approval, which cannot be requested in a channel. It was not run. ' +
    'Do not retry it; continue without it or tell the user it needs approval.',
};

/** A downloaded attachment, ready to place in the sandbox. */
export interface ChannelDownloadedFile {
  id: string;
  filename: string;
  mime: string;
  content: Buffer;
}

/** One requested file: downloaded, or why it could not be. */
export type ChannelDownload = ChannelDownloadedFile | { id: string; error: string };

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
  /**
   * Downloads files from a followed thread at the same time, giving each as soon as it arrives. The ids come from the
   * turn or fetch_messages.
   */
  downloadAttachments(input: { thread_ref: string; file_ids: string[] }): AsyncIterable<ChannelDownload>;
}
