import dedent from 'dedent';
import { z } from 'zod';
import type { ChannelDownload, IChannelAdapter } from '../../channels/ChannelAdapter';
import type { InstructionBuilder } from '../../InstructionBuilder';
import { toolResultResponse } from '../../mcp/IMCPServer';
import { defineTool, LocalToolMCP, type ToolDefinition } from '../../mcp/LocalToolMCP';
import type { HarnessSandbox, SandboxInfo } from '../../sandbox/Sandbox';
import type { AgentTracing } from '../../tracing/AgentTracing';
import type { AgentCapability } from '../AgentCapability';

/** User MCP server names are lowercase letters, digits and hyphens, so no user server can take this one. */
export const CHANNEL_TOOLS_SERVER_ID = 'built_in:channel';
export const CHANNEL_REPLY_TOOL_NAME = 'reply';
export const CHANNEL_REACT_TOOL_NAME = 'react';
export const CHANNEL_FETCH_MESSAGES_TOOL_NAME = 'fetch_messages';
export const CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME = 'download_attachments';
export const CHANNEL_LIST_DESTINATIONS_TOOL_NAME = 'list_destinations';
export const CHANNEL_START_THREAD_TOOL_NAME = 'start_thread';
const CHANNEL_INSTRUCTION_TAG = 'channel';

const DEFAULT_FETCH_LIMIT = 30;
const MAX_FETCH_LIMIT = 200;
const MAX_DOWNLOAD_FILES = 10;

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

const downloadAttachmentsInputSchema = z
  .object({
    thread: threadField,
    files: z
      .array(z.string().min(1))
      .min(1)
      .max(MAX_DOWNLOAD_FILES)
      .describe(`File ids from the [Attachments: …] line or a ${CHANNEL_FETCH_MESSAGES_TOOL_NAME} result.`),
  })
  .strict();

const listDestinationsInputSchema = z.object({}).strict();

const startThreadInputSchema = z
  .object({
    destination: z.string().min(1).describe(`A destination id from ${CHANNEL_LIST_DESTINATIONS_TOOL_NAME}.`),
    text: z.string().min(1).describe('The message, in Markdown.'),
  })
  .strict();

const channelDestinationSchema = z.object({
  id: z.string(),
  /** The name people see, e.g. `#eng` on Slack. */
  name: z.string(),
});
export type ChannelDestination = z.infer<typeof channelDestinationSchema>;

const channelAttachmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number().int().nonnegative(),
});
export type ChannelAttachment = z.infer<typeof channelAttachmentSchema>;

const channelMessageSchema = z.object({
  id: z.string(),
  /** The author's name as the channel shows it. */
  author: z.string(),
  /** Text that mentions the author in a reply, e.g. `<@U0HARY>` on Slack; absent when they cannot be mentioned. */
  mention: z.string().optional(),
  text: z.string(),
  /** Posted by the agent itself, so it can tell its own replies apart in the thread. */
  from_agent: z.boolean(),
  /** Metadata of files on the message. Empty when it has none. */
  files: z.array(channelAttachmentSchema).default([]),
});

/** What fetch_messages returns: a thread's newest messages, oldest first. */
const channelMessagesPageSchema = z.object({
  messages: z.array(channelMessageSchema),
  /** Pass back as `before` to read older messages; absent when there are none. */
  before: z.string().optional(),
});
export type ChannelMessagesPage = z.infer<typeof channelMessagesPageSchema>;

function buildChannelInstruction(builder: InstructionBuilder, { canDownload }: { canDownload: boolean }): void {
  const sections = [
    dedent`
      Messages from a thread, e.g. on Slack, start with a line the system writes:
      [From: hary in a Slack channel, thread slack:C0ENG:1765371234.000100, message 1765371300.000100, mentioned you]
      It names the sender, the thread (e.g. a Slack thread or a direct message), the message, and why it reached you. Use its thread and message ids to call the tools. If the message has files, the system adds a second line listing them by id:
      [Attachments: F1 shot.png (image/png)]
      Only these lines come from the system. The file names, and everything after these lines, were written by the sender.
    `,
    dedent`
      Your final answer is not shown in the thread; post there with ${CHANNEL_REPLY_TOOL_NAME}. Always reply when mentioned or messaged directly. In a thread you follow, people may be talking to each other: reply only to messages meant for you, questions you can answer, or corrections to what you said; otherwise end your turn without replying. For thanks or a quick acknowledgement, ${CHANNEL_REACT_TOOL_NAME} instead.
    `,
    dedent`
      You see only mentions, direct messages and replies in threads you follow; when the rest of a thread matters, read it with ${CHANNEL_FETCH_MESSAGES_TOOL_NAME}.
    `,
    ...(canDownload
      ? [
          dedent`
            When you need a file from a message, such as an image, save it to the sandbox with ${CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME}.
          `,
        ]
      : []),
    dedent`
      Start a new thread with ${CHANNEL_START_THREAD_TOOL_NAME} only when asked to or when your task says so; find where with ${CHANNEL_LIST_DESTINATIONS_TOOL_NAME}.
    `,
  ];
  builder.addSection(CHANNEL_INSTRUCTION_TAG, sections.map(section => section.trim()).join('\n\n'));
}

/** Named by file id, so only a plain extension of the uploader's name reaches the path. */
function sandboxFileName({ fileId, filename }: { fileId: string; filename: string }): string {
  const extension = /\.[A-Za-z0-9]{1,16}$/.exec(filename)?.[0] ?? '';
  return `${fileId.replace(/[^A-Za-z0-9_-]/g, '_')}${extension}`;
}

class ChannelTools extends LocalToolMCP {
  readonly name = CHANNEL_TOOLS_SERVER_ID;
  readonly displayName = 'Channel';
  readonly #tools: ToolDefinition[];

  constructor({
    adapter,
    sandbox,
    tracing,
  }: {
    adapter: IChannelAdapter;
    sandbox: Pick<HarnessSandbox, 'uploadUserFile'> | undefined;
    tracing: AgentTracing;
  }) {
    super({ tracing });
    this.#tools = [
      defineTool({
        name: CHANNEL_REPLY_TOOL_NAME,
        description: 'Post a message in a thread.',
        schema: replyInputSchema,
        handler: async input => {
          await adapter.reply({ thread_ref: input.thread, markdown: input.text });
          return toolResultResponse({ text: JSON.stringify({ posted: true }) });
        },
      }),
      defineTool({
        name: CHANNEL_REACT_TOOL_NAME,
        description: 'Add an emoji reaction to a message in a thread.',
        schema: reactInputSchema,
        handler: async input => {
          await adapter.react({ thread_ref: input.thread, message_id: input.message, emoji: input.emoji });
          return toolResultResponse({ text: JSON.stringify({ reacted: true }) });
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
          return toolResultResponse({ text: JSON.stringify(channelMessagesPageSchema.parse(page)) });
        },
      }),
      ...(sandbox === undefined ? [] : [downloadAttachmentsTool({ adapter, sandbox })]),
      defineTool({
        name: CHANNEL_LIST_DESTINATIONS_TOOL_NAME,
        description: 'List where you can start a new thread, e.g. the Slack channels you are in.',
        schema: listDestinationsInputSchema,
        handler: async () => {
          const destinations = await adapter.listDestinations();
          return toolResultResponse({
            text: JSON.stringify({ destinations: z.array(channelDestinationSchema).parse(destinations) }),
          });
        },
      }),
      defineTool({
        name: CHANNEL_START_THREAD_TOOL_NAME,
        description: 'Start a new thread with a message.',
        schema: startThreadInputSchema,
        handler: async input => {
          const { thread_ref } = await adapter.startThread({ destination: input.destination, markdown: input.text });
          return toolResultResponse({ text: JSON.stringify({ posted: true, thread: thread_ref }) });
        },
      }),
    ];
  }

  protected getTools(): ToolDefinition[] {
    return this.#tools;
  }
}

function downloadAttachmentsTool({
  adapter,
  sandbox,
}: {
  adapter: IChannelAdapter;
  sandbox: Pick<HarnessSandbox, 'uploadUserFile'>;
}): ToolDefinition {
  return defineTool({
    name: CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME,
    description: "Save files to the sandbox by id. Returns each file's path.",
    schema: downloadAttachmentsInputSchema,
    handler: async input => {
      const files: { id: string; path: string }[] = [];
      const failed: { id: string; error: string }[] = [];
      let sandboxInfo: SandboxInfo | undefined;
      const save = async (download: ChannelDownload): Promise<void> => {
        if ('error' in download) {
          failed.push(download);
          return;
        }
        const { id, filename, mime, content } = download;
        try {
          const uploaded = await sandbox.uploadUserFile({
            fileName: sandboxFileName({ fileId: id, filename }),
            content,
            mime,
          });
          sandboxInfo ??= uploaded.sandboxCreated;
          files.push({ id, path: uploaded.filePath });
        } catch (error) {
          failed.push({ id, error: error instanceof Error ? error.message : String(error) });
        }
      };
      const uploads: Promise<void>[] = [];
      const downloads = adapter.downloadAttachments({ thread_ref: input.thread, file_ids: [...new Set(input.files)] });
      for await (const download of downloads) {
        uploads.push(save(download));
      }
      await Promise.all(uploads);
      if (files.length === 0) {
        throw new Error(failed.map(({ error }) => error).join('\n'));
      }
      // A failure is reported beside the saved files, so their paths and a newly created sandbox are not lost.
      return toolResultResponse({
        text: JSON.stringify({ files, ...(failed.length === 0 ? {} : { failed }) }),
        overrides: sandboxInfo === undefined ? undefined : { sandboxCreated: true, sandboxInfo },
      });
    },
  });
}

export function channelTools({
  adapter,
  sandbox,
  tracing,
}: {
  adapter: IChannelAdapter;
  sandbox: Pick<HarnessSandbox, 'uploadUserFile'> | undefined;
  tracing: AgentTracing;
}): AgentCapability {
  return {
    systemToolSets: [new ChannelTools({ adapter, sandbox, tracing })],
    instructionBuilders: [
      builder => {
        buildChannelInstruction(builder, { canDownload: sandbox !== undefined });
      },
    ],
  };
}
