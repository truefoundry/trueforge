import {
  EventType,
  type SessionHandle,
  type Sessions,
  type Subject,
  type TurnStreamingEvent,
} from '@truefoundry/trueforge-core/agent-session';
import { extractErrorLogFields } from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import { z } from 'zod';
import { startTurnInProcess, type BeginTurnExecutionDeps } from '../apis/turns';
import type { AgentRecord } from '../db/agentStore';
import type { ITriggerStore, TriggerRecord } from '../db/triggerStore';
import { slackThreadOf, type RespondReason, type SlackInboundMessage } from './slack/gate';
import {
  fetchSlackUserName,
  postSlackThreadMessage,
  postSlackThreadReply,
  setSlackThreadStatus,
} from './slack/slackApi';
import { slackThreadCapability, withSlackMentions, type SlackTurnState } from './slack/slackTools';

/** Shown in Slack when the bound agent cannot run from a channel; the reason goes to the server log. */
export const AGENT_UNAVAILABLE_NOTICE =
  "I can't run from Slack right now: this agent isn't set up for it. An admin can find details in the server logs.";
const TURN_FAILED_NOTICE =
  "Sorry, I couldn't finish that. If it keeps happening, ask an admin to check the server logs.";
const TURN_PAUSED_NOTICE =
  "I'm stuck waiting for an approval or sign-in that can't be given from Slack. Ask an admin to check this agent's setup.";
/** How the bot's own handle reads in the agent's input; the Slack instructions explain it. */
const SELF_MENTION = '@you';

/** A final `model.message` content: plain text, or text and refusal parts. */
const FinalMessageContentSchema = z.union([
  z.string(),
  z.array(z.looseObject({ type: z.string(), text: z.string().optional() })),
]);

export interface ChannelTurnRequest {
  trigger: TriggerRecord;
  agent: AgentRecord;
  message: SlackInboundMessage;
  threadRef: string;
  reason: RespondReason;
}

export interface ChannelTurnDeps<TTransaction> {
  sessions: Sessions<TTransaction>;
  triggerStore: ITriggerStore<TTransaction>;
  logger: Logger;
}

/** The identity a trigger's turns run as and its sessions are owned by. */
export function triggerBotSubject(trigger: TriggerRecord): Subject {
  return { subject_id: trigger.id, subject_type: 'agent_channel', subject_display_name: trigger.name };
}

/** Posts a short notice in the message's thread. Never rejects: failures are logged. */
export async function postChannelNotice({
  trigger,
  message,
  text,
  logger,
}: {
  trigger: TriggerRecord;
  message: SlackInboundMessage;
  text: string;
  logger: Logger;
}): Promise<void> {
  try {
    await postSlackThreadMessage({
      botToken: trigger.manifest.bot_token,
      channel: message.channelId,
      threadTs: message.threadTs,
      text,
    });
  } catch (error) {
    logger.warn('Slack: could not post notice to thread', { trigger_id: trigger.id, ...extractErrorLogFields(error) });
  }
}

/** Falls back to the user id: a failed lookup must not stop the turn. */
async function speakerName({
  trigger,
  message,
  logger,
}: {
  trigger: TriggerRecord;
  message: SlackInboundMessage;
  logger: Logger;
}): Promise<string | undefined> {
  const { userId } = message;
  if (userId === undefined) {
    return undefined;
  }
  try {
    return await fetchSlackUserName({ botToken: trigger.manifest.bot_token, userId });
  } catch (error) {
    logger.warn('Slack: could not resolve user name', { trigger_id: trigger.id, ...extractErrorLogFields(error) });
    return userId;
  }
}

/** The message as the agent sees it: `<speaker> - <text>`, with the bot's own handle shown as `@you`. */
function turnInputText({
  message,
  botUserId,
  speaker,
}: {
  message: SlackInboundMessage;
  botUserId: string;
  speaker: string | undefined;
}): string {
  const text = message.text.replaceAll(`<@${botUserId}>`, SELF_MENTION).trim() || '(empty message)';
  return speaker === undefined ? text : `${speaker} - ${text}`;
}

/** The text of a turn's final message; empty when it has none. */
function finalMessageText(content: unknown): string {
  const parsed = FinalMessageContentSchema.safeParse(content);
  if (!parsed.success) {
    return '';
  }
  const text =
    typeof parsed.data === 'string'
      ? parsed.data
      : parsed.data.flatMap(part => (part.type === 'text' && part.text !== undefined ? [part.text] : [])).join('');
  return text.trim();
}

async function threadSession<TTransaction>({
  request,
  deps,
}: {
  request: ChannelTurnRequest;
  deps: ChannelTurnDeps<TTransaction>;
}): Promise<SessionHandle<TTransaction>> {
  const { trigger, agent, threadRef } = request;
  // Checked first: a thread the agent started from another session is only findable here.
  const mapped = await deps.triggerStore.getChannelThread({ trigger_id: trigger.id, thread_ref: threadRef });
  if (mapped !== undefined) {
    const existing = await deps.sessions.get({ tenant_id: trigger.tenant_id, session_id: mapped.session_id });
    if (existing !== undefined) {
      return existing;
    }
  }
  const { session } = await deps.sessions.getOrCreateByExternalId({
    tenant_id: trigger.tenant_id,
    external_id: `${trigger.id}:${threadRef}`,
    // TODO(POC): owned by the trigger creator and tagged `ui` so Chat History lists it; revert to the bot + `slack`.
    created_by_subject: trigger.created_by_subject,
    agent: { type: 'reference', id: agent.id, name: agent.name },
    source: { type: 'trigger', id: trigger.id, thread_ref: threadRef },
    metadata: { 'tfg.source': 'ui' },
  });
  return session;
}

/**
 * Runs one Slack message as a turn on the thread's session, as the bot. Never rejects: failures
 * are logged and reported in the thread. `execution` must already be resolved for the agent.
 */
export async function startChannelTurn<TTransaction>({
  request,
  execution,
  deps,
}: {
  request: ChannelTurnRequest;
  execution: BeginTurnExecutionDeps<TTransaction>;
  deps: ChannelTurnDeps<TTransaction>;
}): Promise<void> {
  const { trigger, message, threadRef, reason } = request;
  const { logger } = deps;
  const thread = slackThreadOf(message);
  const botToken = trigger.manifest.bot_token;
  const knownUsers = new Map<string, string>();
  const turnState: SlackTurnState = { repliedInCurrentThread: false, statusSet: false };
  const notify = (text: string) => postChannelNotice({ trigger, message, text, logger });
  // A direct question always gets an answer; in a followed thread, not replying is the agent's choice.
  const postFallbackReply = async (text: string): Promise<void> => {
    try {
      await postSlackThreadReply({
        botToken,
        channel: thread.channelId,
        threadTs: thread.threadTs,
        markdown: withSlackMentions({ text, users: knownUsers }),
      });
    } catch (error) {
      logger.warn('Slack: could not post the final message', {
        trigger_id: trigger.id,
        ...extractErrorLogFields(error),
      });
    }
  };
  const clearStatus = async (): Promise<void> => {
    try {
      await setSlackThreadStatus({ botToken, channel: thread.channelId, threadTs: thread.threadTs, status: '' });
    } catch (error) {
      logger.info('Slack: could not clear thread status', { trigger_id: trigger.id, ...extractErrorLogFields(error) });
    }
  };
  // Must not throw or await Slack: it runs inside the turn's event drain.
  const watchTurn = (event: TurnStreamingEvent): Promise<void> => {
    if (event.type === EventType.TURN_DONE) {
      if (turnState.statusSet) {
        void clearStatus();
      }
      if (event.state.status === 'error') {
        logger.warn('Slack: turn ended with an error', { trigger_id: trigger.id, message: event.state.message });
        void notify(TURN_FAILED_NOTICE);
      } else if (event.state.status === 'done' && reason !== 'thread_reply' && !turnState.repliedInCurrentThread) {
        const text = finalMessageText(event.state.output?.content);
        if (text !== '') {
          void postFallbackReply(text);
        }
      }
    } else if (event.type === EventType.TURN_UPDATE && event.state.status === 'paused') {
      void notify(TURN_PAUSED_NOTICE);
    }
    return Promise.resolve();
  };

  try {
    const speaker = await speakerName({ trigger, message, logger });
    const content = turnInputText({ message, botUserId: trigger.manifest.bot_user_id, speaker });
    const session = await threadSession({ request, deps });
    await deps.triggerStore.upsertChannelThread({
      trigger_id: trigger.id,
      thread_ref: threadRef,
      session_id: session.session_id,
    });
    if (speaker !== undefined && message.userId !== undefined) {
      knownUsers.set(speaker, message.userId);
    }
    const slackTools = () =>
      slackThreadCapability({
        trigger,
        sessionId: session.session_id,
        currentThread: thread,
        currentMessageTs: message.ts,
        knownUsers,
        turnState,
        triggerStore: deps.triggerStore,
        logger,
      });
    const turn = await startTurnInProcess({
      session,
      input: [{ type: 'user.message', content }],
      // Continue from the thread's latest turn, cancelling it if it is still running.
      previous_turn_id: undefined,
      userRef: trigger.id,
      // The Slack tool set already carries slack_post_message for this bot.
      deps: { ...execution, capabilitiesStore: { list: () => [slackTools()] }, resolveAgentCapabilities: undefined },
      onEvent: watchTurn,
    });
    logger.info('Slack: turn started', {
      trigger_id: trigger.id,
      session_id: session.session_id,
      turn_id: turn.id,
    });
  } catch (error) {
    logger.error('Slack: turn could not start', { trigger_id: trigger.id, ...extractErrorLogFields(error) });
    await notify(TURN_FAILED_NOTICE);
  }
}
