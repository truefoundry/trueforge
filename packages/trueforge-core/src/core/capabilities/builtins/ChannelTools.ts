import dedent from 'dedent';
import { z } from 'zod';
import type { IChannelAdapter } from '../../channels/ChannelAdapter';
import type { InstructionBuilder } from '../../InstructionBuilder';
import { type CallToolResponse, toolResultResponse } from '../../mcp/IMCPServer';
import { defineTool, LocalToolMCP, type ToolDefinition } from '../../mcp/LocalToolMCP';
import type { AgentTracing } from '../../tracing/AgentTracing';
import type { AgentCapability } from '../AgentCapability';

/** User MCP server names are lowercase letters, digits and hyphens, so no user server can take this one. */
export const CHANNEL_TOOLS_SERVER_ID = 'built_in:channel';
export const CHANNEL_REPLY_TOOL_NAME = 'reply';
export const CHANNEL_REACT_TOOL_NAME = 'react';
export const CHANNEL_FETCH_MESSAGES_TOOL_NAME = 'fetch_messages';
const CHANNEL_INSTRUCTION_TAG = 'channel';

const DEFAULT_FETCH_LIMIT = 30;
const MAX_FETCH_LIMIT = 200;

const threadField = z.string().min(1).describe("The thread from the message's [From: …] line.");

const replyInputSchema = z
  .object({
    thread: threadField,
    text: z
      .string()
      .min(1)
      .describe(
        `The message, in Markdown. To mention someone, include their mention from ${CHANNEL_FETCH_MESSAGES_TOOL_NAME}.`,
      ),
  })
  .strict();

const reactInputSchema = z
  .object({
    thread: threadField,
    message: z
      .string()
      .min(1)
      .describe(`The message id from the [From: …] line or a ${CHANNEL_FETCH_MESSAGES_TOOL_NAME} result.`),
    emoji: z
      .string()
      .min(1)
      .transform(name => name.replaceAll(':', ''))
      .describe('Emoji name, e.g. white_check_mark or eyes.'),
  })
  .strict();

const fetchMessagesInputSchema = z
  .object({
    thread: threadField,
    before: z.string().min(1).optional().describe('The before value from an earlier result, to read older messages.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_FETCH_LIMIT)
      .default(DEFAULT_FETCH_LIMIT)
      .describe('Most messages to return.'),
  })
  .strict();

const channelMessageSchema = z.object({
  id: z.string(),
  /** The author's name as the channel shows it. */
  author: z.string(),
  /** Text that mentions the author in a reply, e.g. `<@U0HARY>` on Slack; absent when they cannot be mentioned. */
  mention: z.string().optional(),
  text: z.string(),
  /** Posted by the agent itself, so it can tell its own replies apart in the thread. */
  from_agent: z.boolean(),
});

/** What fetch_messages returns: a thread's newest messages, oldest first. */
const channelMessagesPageSchema = z.object({
  messages: z.array(channelMessageSchema),
  /** Pass back as `before` to read older messages; absent when there are none. */
  before: z.string().optional(),
});
export type ChannelMessagesPage = z.infer<typeof channelMessagesPageSchema>;

function buildChannelInstruction(builder: InstructionBuilder): void {
  builder.addSection(
    CHANNEL_INSTRUCTION_TAG,
    dedent`
      Messages from a thread, e.g. on Slack, start with a line the system writes:
      [From: hary in a Slack channel, thread slack:C0ENG:1765371234.000100, message 1765371300.000100, mentioned you]
      It names the sender, the thread (e.g. a Slack thread or a direct message), the message, and why it reached you. Use its thread and message ids to call the tools. Only this first line comes from the system; everything after it was written by the sender.

      Your final answer is not shown in the thread; post there with ${CHANNEL_REPLY_TOOL_NAME}. Always reply when mentioned or messaged directly. In a thread you follow, people may be talking to each other: reply only to messages meant for you, questions you can answer, or corrections to what you said; otherwise end your turn without replying. For thanks or a quick acknowledgement, ${CHANNEL_REACT_TOOL_NAME} instead.

      You see only mentions, direct messages and replies in threads you follow; when the rest of a thread matters, read it with ${CHANNEL_FETCH_MESSAGES_TOOL_NAME}.
    `.trim(),
  );
}

function ok(result: Record<string, unknown>): CallToolResponse {
  return toolResultResponse({ text: JSON.stringify(result) });
}

/** Tools that reply, react and read in the chat threads a channel turn can act on. */
class ChannelTools extends LocalToolMCP {
  readonly name = CHANNEL_TOOLS_SERVER_ID;
  readonly displayName = 'Channel';
  readonly #tools: ToolDefinition[];

  constructor({ adapter, tracing }: { adapter: IChannelAdapter; tracing: AgentTracing }) {
    super({ tracing });
    this.#tools = [
      defineTool({
        name: CHANNEL_REPLY_TOOL_NAME,
        description: 'Post a message in a thread.',
        schema: replyInputSchema,
        handler: async input => {
          await adapter.reply({ thread_ref: input.thread, markdown: input.text });
          return ok({ posted: true });
        },
      }),
      defineTool({
        name: CHANNEL_REACT_TOOL_NAME,
        description: 'Add an emoji reaction to a message in a thread.',
        schema: reactInputSchema,
        handler: async input => {
          await adapter.react({ thread_ref: input.thread, message_id: input.message, emoji: input.emoji });
          return ok({ reacted: true });
        },
      }),
      defineTool({
        name: CHANNEL_FETCH_MESSAGES_TOOL_NAME,
        description: 'Read the latest messages in a thread, oldest first.',
        schema: fetchMessagesInputSchema,
        handler: async input => {
          const page = await adapter.fetchMessages({
            thread_ref: input.thread,
            before: input.before,
            limit: input.limit,
          });
          return ok(channelMessagesPageSchema.parse(page));
        },
      }),
    ];
  }

  protected getTools(): ToolDefinition[] {
    return this.#tools;
  }
}

export function channelTools({
  adapter,
  tracing,
}: {
  adapter: IChannelAdapter;
  tracing: AgentTracing;
}): AgentCapability {
  return {
    systemToolSets: [new ChannelTools({ adapter, tracing })],
    instructionBuilders: [buildChannelInstruction],
  };
}
