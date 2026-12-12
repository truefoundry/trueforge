import {
  defineTool,
  extractErrorLogFields,
  LocalToolMCP,
  NOOP_AGENT_TRACING,
  toolResultResponse,
  type AgentCapability,
  type CallToolResponse,
  type InstructionBuilder,
  type ToolDefinition,
} from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import { z } from 'zod';
import { EmptyCapabilitiesStore, type ResolveAgentCapabilities } from '../../db/capabilitiesStore';
import type { ITriggerStore, TriggerRecord } from '../../db/triggerStore';
import { buildSlackThreadRef, type SlackThread } from './gate';
import {
  addSlackReaction,
  fetchSlackThreadMessages,
  fetchSlackUserName,
  postSlackChannelMessage,
  postSlackThreadReply,
  resolveSlackChannelId,
  setSlackThreadStatus,
  type SlackThreadMessage,
} from './slackApi';

const SLACK_TOOLS_SERVER_ID = 'slack';
export const SLACK_FETCH_THREAD_TOOL_NAME = 'slack_fetch_thread';
export const SLACK_REPLY_TOOL_NAME = 'slack_reply';
export const SLACK_REACT_TOOL_NAME = 'slack_react';
export const SLACK_SET_STATUS_TOOL_NAME = 'slack_set_status';
export const SLACK_POST_MESSAGE_TOOL_NAME = 'slack_post_message';
const SLACK_INSTRUCTION_TAG = 'slack';
const DEFAULT_FETCH_LIMIT = 30;
const MAX_FETCH_LIMIT = 200;
/** Replies past Slack's message limit are uploaded as a file; this only bounds one tool call. */
const MAX_REPLY_CHARS = 200_000;
const MAX_STATUS_CHARS = 100;
const THREAD_ID_SEPARATOR = '/';
const NOT_FOLLOWED_ERROR =
  'This conversation does not follow that thread. Use a thread id from an earlier tool result.';
const BAD_THREAD_ID_ERROR = 'thread must be a thread id from an earlier tool result.';
/** An `@` that is not already part of a Slack mention (`<@U…>`). */
const UNRESOLVED_MENTION = /(?<!<)@/;

const threadIdField = z
  .string()
  .min(1)
  .optional()
  .describe(
    'Thread id from an earlier tool result, for another thread of this conversation. Omit for the current thread.',
  );

const fetchThreadInputSchema = z
  .object({
    thread: threadIdField,
    before: z.string().min(1).optional().describe('The before value from a previous result, to read older messages.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_FETCH_LIMIT)
      .default(DEFAULT_FETCH_LIMIT)
      .describe('Most messages to return.'),
  })
  .strict();

const replyInputSchema = z
  .object({
    thread: threadIdField,
    text: z.string().min(1).max(MAX_REPLY_CHARS).describe('The reply, in Markdown.'),
  })
  .strict();

const reactInputSchema = z
  .object({
    emoji: z
      .string()
      .min(1)
      .transform(name => name.replaceAll(':', ''))
      .describe('Slack emoji name, e.g. white_check_mark or eyes.'),
  })
  .strict();

const setStatusInputSchema = z
  .object({
    status: z.string().max(MAX_STATUS_CHARS).describe('Short status such as "Looking into it…"; empty clears it.'),
  })
  .strict();

const postMessageInputSchema = z
  .object({
    channel: z.string().min(1).describe('Channel to post in: #name or channel id. The bot must be a member.'),
    text: z.string().min(1).max(MAX_REPLY_CHARS).describe('The message, in Markdown.'),
    bot: z.string().min(1).optional().describe('Which bot posts; needed only when you can post as more than one.'),
  })
  .strict();

/** What this turn did in Slack; read after the turn ends to decide on the fallback post and status cleanup. */
export interface SlackTurnState {
  repliedInCurrentThread: boolean;
  statusSet: boolean;
}

export interface SlackToolsContext<TTransaction> {
  trigger: TriggerRecord;
  sessionId: string;
  /** The thread whose message started this turn. */
  currentThread: SlackThread;
  /** That message's ts: the agent already has it, so reads leave it out. */
  currentMessageTs: string;
  /** Display name → Slack user id for people this turn has seen; turns `@name` in replies into mentions. */
  knownUsers: Map<string, string>;
  /** Shared with the turn's starter, which reads it once the turn ends. */
  turnState: SlackTurnState;
  triggerStore: Pick<ITriggerStore<TTransaction>, 'getChannelThread' | 'upsertChannelThread'>;
  logger: Logger;
}

function buildSlackInstruction(builder: InstructionBuilder): void {
  builder.addSection(
    SLACK_INSTRUCTION_TAG,
    [
      'This conversation happens in Slack. Several people may take part. Each user message arrives as `<name> - <text>`; a mention of you shows as @you. To mention someone in a reply, write @ and their name exactly as shown, for example @hary.ahuja.',
      `You only receive messages that mention you, direct messages, and replies in threads you follow, so a thread can hold messages you never saw. When earlier messages could matter, call ${SLACK_FETCH_THREAD_TOOL_NAME}, compare the result with what you already have, and ignore repeats.`,
      `Your final answer is not shown in Slack. To say anything in Slack, call ${SLACK_REPLY_TOOL_NAME}. Always reply when you are mentioned or messaged directly. In a thread you follow, people may be talking to each other: reply only when the message is meant for you, asks something you can answer, or corrects something you said; otherwise end your turn without replying. To acknowledge without words (for example a thank-you), call ${SLACK_REACT_TOOL_NAME}.`,
      `Before work that will take a while, call ${SLACK_SET_STATUS_TOOL_NAME} with a short status so people know you are on it.`,
      `To start a new conversation in another channel, call ${SLACK_POST_MESSAGE_TOOL_NAME}; replies to that post come back here too.`,
    ].join('\n\n'),
  );
}

function buildSlackPostInstruction({ builder, botNames }: { builder: InstructionBuilder; botNames: string[] }): void {
  builder.addSection(
    SLACK_INSTRUCTION_TAG,
    [
      `You can post in Slack as ${botNames.join(', ')} with ${SLACK_POST_MESSAGE_TOOL_NAME}. Each post starts a thread, and replies in it come back to this conversation as new messages written as \`<name> - <text>\`.`,
      'Only post in Slack when asked to, or when your task says to.',
    ].join('\n\n'),
  );
}

function errorResponse(message: string): CallToolResponse {
  return toolResultResponse({ text: JSON.stringify({ error: message }), isError: true });
}

/** Slack failures become tool errors the model can read, not turn failures. */
async function catchSlackErrors({
  logger,
  triggerIds,
  run,
}: {
  logger: Logger;
  triggerIds: string[];
  run: () => Promise<CallToolResponse>;
}): Promise<CallToolResponse> {
  try {
    return await run();
  } catch (error) {
    logger.warn('Slack tool call failed', { trigger_ids: triggerIds, ...extractErrorLogFields(error) });
    return errorResponse(error instanceof Error ? error.message : 'Slack request failed');
  }
}

/**
 * `slack_post_message`: a new top-level post as one of `triggers`' bots, which starts a thread. The
 * thread is mapped to `sessionId`, so replies in it come back to that session.
 */
function slackPostMessageTool<TTransaction>({
  triggers,
  sessionId,
  triggerStore,
  logger,
  toMarkdown,
}: {
  triggers: TriggerRecord[];
  sessionId: string;
  triggerStore: Pick<ITriggerStore<TTransaction>, 'upsertChannelThread'>;
  logger: Logger;
  /** Last rewrite before posting, e.g. turning known `@name`s into mentions. */
  toMarkdown: (text: string) => string;
}): ToolDefinition {
  const post = async (input: z.infer<typeof postMessageInputSchema>): Promise<CallToolResponse> => {
    const trigger =
      input.bot === undefined && triggers.length === 1
        ? triggers[0]
        : triggers.find(candidate => candidate.name === input.bot);
    if (trigger === undefined) {
      return errorResponse(`Set bot to one of: ${triggers.map(candidate => candidate.name).join(', ')}.`);
    }
    const botToken = trigger.manifest.bot_token;
    const channelId = await resolveSlackChannelId({ botToken, channel: input.channel });
    const threadTs = await postSlackChannelMessage({ botToken, channel: channelId, markdown: toMarkdown(input.text) });
    const thread = { teamId: trigger.manifest.team_id, channelId, threadTs };
    await triggerStore.upsertChannelThread({
      trigger_id: trigger.id,
      thread_ref: buildSlackThreadRef(thread),
      session_id: sessionId,
    });
    return toolResultResponse({ text: JSON.stringify({ posted: true, thread: threadId(thread) }) });
  };
  return defineTool({
    name: SLACK_POST_MESSAGE_TOOL_NAME,
    description:
      'Post a new message in a Slack channel as the bot. It starts a thread, and replies in that thread come back to this conversation.',
    schema: postMessageInputSchema,
    handler: input =>
      catchSlackErrors({ logger, triggerIds: triggers.map(trigger => trigger.id), run: () => post(input) }),
  });
}

function threadId(thread: SlackThread): string {
  return `${thread.channelId}${THREAD_ID_SEPARATOR}${thread.threadTs}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrites `@name` for each known name into a Slack mention. Longest names first, so `@hary.ahuja`
 * is not caught by a shorter `@hary`; a name only matches where it ends.
 */
export function withSlackMentions({ text, users }: { text: string; users: Map<string, string> }): string {
  const names = [...users.keys()].sort((a, b) => b.length - a.length);
  return names.reduce(
    // A trailing dot only continues the name when more name follows it (`@hary.ahuja`), not at a sentence end.
    (result, name) =>
      result.replace(new RegExp(`@${escapeRegExp(name)}(?![\\w-]|\\.\\w)`, 'g'), `<@${users.get(name) ?? ''}>`),
    text,
  );
}

class SlackThreadTools<TTransaction> extends LocalToolMCP {
  readonly name = SLACK_TOOLS_SERVER_ID;
  readonly displayName = 'Slack';
  override readonly tracingEnabled = false;
  readonly #context: SlackToolsContext<TTransaction>;
  readonly #learnedThreads = new Set<string>();
  readonly #tools: ToolDefinition[];

  constructor(context: SlackToolsContext<TTransaction>) {
    super({ tracing: NOOP_AGENT_TRACING });
    this.#context = context;
    this.#tools = this.#buildTools();
  }

  #buildTools(): ToolDefinition[] {
    return [
      defineTool({
        name: SLACK_FETCH_THREAD_TOOL_NAME,
        description:
          'Read the latest messages of a Slack thread this conversation follows, oldest first. Leaves out the message you are answering and your own posts.',
        schema: fetchThreadInputSchema,
        handler: input => this.#run(() => this.#fetchThread(input)),
      }),
      defineTool({
        name: SLACK_REPLY_TOOL_NAME,
        description: 'Post a reply as the bot in a Slack thread this conversation follows.',
        schema: replyInputSchema,
        handler: input => this.#run(() => this.#reply(input)),
      }),
      defineTool({
        name: SLACK_REACT_TOOL_NAME,
        description: 'Add an emoji reaction to the message you are answering.',
        schema: reactInputSchema,
        handler: input => this.#run(() => this.#react(input)),
      }),
      defineTool({
        name: SLACK_SET_STATUS_TOOL_NAME,
        description:
          'Show a short status under the current thread while you work. Cleared when you reply or the turn ends.',
        schema: setStatusInputSchema,
        handler: input => this.#run(() => this.#setStatus(input)),
      }),
      slackPostMessageTool({
        triggers: [this.#context.trigger],
        sessionId: this.#context.sessionId,
        triggerStore: this.#context.triggerStore,
        logger: this.#context.logger,
        toMarkdown: text => withSlackMentions({ text, users: this.#context.knownUsers }),
      }),
    ];
  }

  protected getTools(): ToolDefinition[] {
    return this.#tools;
  }

  #run(run: () => Promise<CallToolResponse>): Promise<CallToolResponse> {
    return catchSlackErrors({ logger: this.#context.logger, triggerIds: [this.#context.trigger.id], run });
  }

  /** The named thread, or the current one; an error message when the id is bad or the thread isn't followed. */
  async #followedThread(id: string | undefined): Promise<SlackThread | string> {
    const { trigger, sessionId, currentThread, triggerStore } = this.#context;
    if (id === undefined) {
      return currentThread;
    }
    const [channelId, threadTs, ...rest] = id.split(THREAD_ID_SEPARATOR);
    if (channelId === undefined || channelId === '' || threadTs === undefined || threadTs === '' || rest.length > 0) {
      return BAD_THREAD_ID_ERROR;
    }
    const thread = { teamId: trigger.manifest.team_id, channelId, threadTs };
    const mapped = await triggerStore.getChannelThread({
      trigger_id: trigger.id,
      thread_ref: buildSlackThreadRef(thread),
    });
    return mapped?.session_id === sessionId ? thread : NOT_FOLLOWED_ERROR;
  }

  async #fetchThread(input: z.infer<typeof fetchThreadInputSchema>): Promise<CallToolResponse> {
    const thread = await this.#followedThread(input.thread);
    if (typeof thread === 'string') {
      return errorResponse(thread);
    }
    const { trigger, currentMessageTs } = this.#context;
    const { messages, hasMore } = await fetchSlackThreadMessages({
      botToken: trigger.manifest.bot_token,
      channel: thread.channelId,
      threadTs: thread.threadTs,
      before: input.before,
      limit: input.limit,
    });
    const unseen = messages.filter(
      message => message.ts !== currentMessageTs && message.user !== trigger.manifest.bot_user_id,
    );
    const names = await this.#userNames(unseen);
    const [oldest] = messages;
    return toolResultResponse({
      text: JSON.stringify({
        thread: threadId(thread),
        messages: unseen.map(message => ({ from: this.#sender({ message, names }), text: message.text ?? '' })),
        ...(hasMore && oldest !== undefined ? { before: oldest.ts } : {}),
      }),
    });
  }

  async #reply(input: z.infer<typeof replyInputSchema>): Promise<CallToolResponse> {
    const thread = await this.#followedThread(input.thread);
    if (typeof thread === 'string') {
      return errorResponse(thread);
    }
    const { trigger, sessionId, triggerStore, knownUsers } = this.#context;
    let markdown = withSlackMentions({ text: input.text, users: knownUsers });
    if (UNRESOLVED_MENTION.test(markdown)) {
      await this.#learnParticipants(thread);
      markdown = withSlackMentions({ text: input.text, users: knownUsers });
    }
    await postSlackThreadReply({
      botToken: trigger.manifest.bot_token,
      channel: thread.channelId,
      threadTs: thread.threadTs,
      markdown,
    });
    await triggerStore.upsertChannelThread({
      trigger_id: trigger.id,
      thread_ref: buildSlackThreadRef(thread),
      session_id: sessionId,
    });
    if (threadId(thread) === threadId(this.#context.currentThread)) {
      // A reply in the thread clears Slack's status line, and makes the fallback post unnecessary.
      this.#context.turnState.repliedInCurrentThread = true;
      this.#context.turnState.statusSet = false;
    }
    return toolResultResponse({ text: JSON.stringify({ posted: true, thread: threadId(thread) }) });
  }

  async #react(input: z.infer<typeof reactInputSchema>): Promise<CallToolResponse> {
    const { trigger, currentThread, currentMessageTs } = this.#context;
    await addSlackReaction({
      botToken: trigger.manifest.bot_token,
      channel: currentThread.channelId,
      ts: currentMessageTs,
      emoji: input.emoji,
    });
    return toolResultResponse({ text: JSON.stringify({ reacted: true }) });
  }

  /** Slack only shows thread status for AI apps; elsewhere it is skipped, not an error the agent should retry. */
  async #setStatus(input: z.infer<typeof setStatusInputSchema>): Promise<CallToolResponse> {
    const { trigger, currentThread, turnState, logger } = this.#context;
    try {
      await setSlackThreadStatus({
        botToken: trigger.manifest.bot_token,
        channel: currentThread.channelId,
        threadTs: currentThread.threadTs,
        status: input.status,
      });
    } catch (error) {
      logger.info('Slack: thread status not available', { trigger_id: trigger.id, ...extractErrorLogFields(error) });
      return toolResultResponse({ text: JSON.stringify({ shown: false, reason: 'Status is not available here.' }) });
    }
    turnState.statusSet = input.status !== '';
    return toolResultResponse({ text: JSON.stringify({ shown: input.status !== '' }) });
  }

  /** Names everyone who posted in the thread, so a reply can mention people this turn hasn't read about. */
  async #learnParticipants(thread: SlackThread): Promise<void> {
    if (this.#learnedThreads.has(threadId(thread))) {
      return;
    }
    const { messages } = await fetchSlackThreadMessages({
      botToken: this.#context.trigger.manifest.bot_token,
      channel: thread.channelId,
      threadTs: thread.threadTs,
      before: undefined,
      limit: MAX_FETCH_LIMIT,
    });
    await this.#userNames(messages);
    this.#learnedThreads.add(threadId(thread));
  }

  /** One lookup per distinct user; a failed lookup leaves the user id. Every name is remembered for mentions. */
  async #userNames(messages: SlackThreadMessage[]): Promise<Map<string, string>> {
    const { trigger, knownUsers } = this.#context;
    const userIds = [...new Set(messages.flatMap(message => (message.user === undefined ? [] : [message.user])))];
    const entries = await Promise.all(
      userIds.map(async (userId): Promise<[string, string]> => {
        const name = await fetchSlackUserName({ botToken: trigger.manifest.bot_token, userId }).catch(() => userId);
        return [userId, name];
      }),
    );
    for (const [userId, name] of entries) {
      knownUsers.set(name, userId);
    }
    return new Map(entries);
  }

  #sender({ message, names }: { message: SlackThreadMessage; names: Map<string, string> }): string {
    if (message.user !== undefined) {
      return names.get(message.user) ?? message.user;
    }
    return message.bot_profile?.name ?? 'a bot';
  }
}

/** Slack read/reply tools and instructions for a turn started from a Slack message. */
export function slackThreadCapability<TTransaction>(context: SlackToolsContext<TTransaction>): AgentCapability {
  return {
    systemToolSets: [new SlackThreadTools(context)],
    instructionBuilders: [buildSlackInstruction],
  };
}

class SlackPostTools extends LocalToolMCP {
  readonly name = SLACK_TOOLS_SERVER_ID;
  readonly displayName = 'Slack';
  override readonly tracingEnabled = false;
  readonly #tools: ToolDefinition[];

  constructor(tool: ToolDefinition) {
    super({ tracing: NOOP_AGENT_TRACING });
    this.#tools = [tool];
  }

  protected getTools(): ToolDefinition[] {
    return this.#tools;
  }
}

/**
 * For turns not started from Slack (UI, schedules, API): lets an agent bound by active Slack triggers
 * post as those bots. Each post's thread is mapped to the session, so replies continue it.
 */
export function createAgentSlackCapabilities<TTransaction>({
  triggerStore,
  logger,
}: {
  triggerStore: Pick<ITriggerStore<TTransaction>, 'listActiveTriggersByAgent' | 'upsertChannelThread'>;
  logger: Logger;
}): ResolveAgentCapabilities {
  return async ({ tenant_id, agent_id, session_id }) => {
    const triggers = await triggerStore.listActiveTriggersByAgent({ tenant_id, agent_id });
    if (triggers.length === 0) {
      return new EmptyCapabilitiesStore();
    }
    const botNames = triggers.map(trigger => trigger.name);
    return {
      list: () => [
        {
          systemToolSets: [
            new SlackPostTools(
              slackPostMessageTool({ triggers, sessionId: session_id, triggerStore, logger, toMarkdown: text => text }),
            ),
          ],
          instructionBuilders: [
            builder => {
              buildSlackPostInstruction({ builder, botNames });
            },
          ],
        },
      ],
    };
  };
}
