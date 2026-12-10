import {
  EventType,
  type SessionHandle,
  type Sessions,
  type Subject,
  type TurnStreamingEvent,
} from '@truefoundry/trueforge-core/agent-session';
import { extractErrorLogFields } from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import { startTurnInProcess, type BeginTurnExecutionDeps } from '../apis/turns';
import type { AgentRecord } from '../db/agentStore';
import type { ITriggerStore, TriggerRecord } from '../db/triggerStore';
import type { KeyedMutex } from './keyedMutex';
import type { SlackInboundMessage } from './slack/gate';
import { postSlackThreadMessage } from './slack/slackApi';

/** Shown in Slack when the bound agent cannot run from a channel; the reason goes to the server log. */
export const AGENT_UNAVAILABLE_NOTICE =
  "I can't run from Slack right now: this agent isn't set up for it. An admin can find details in the server logs.";
const TURN_FAILED_NOTICE =
  "Sorry, I couldn't finish that. If it keeps happening, ask an admin to check the server logs.";
const TURN_PAUSED_NOTICE =
  "I'm stuck waiting for an approval or sign-in that can't be given from Slack. Ask an admin to check this agent's setup.";

export interface ChannelTurnRequest {
  trigger: TriggerRecord;
  agent: AgentRecord;
  message: SlackInboundMessage;
  threadRef: string;
}

export interface ChannelTurnDeps<TTransaction> {
  sessions: Sessions<TTransaction>;
  triggerStore: ITriggerStore<TTransaction>;
  logger: Logger;
  /** Serializes turn starts per thread, so a quick second message cancels the first turn instead of forking. */
  threadLocks: KeyedMutex;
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

/** The message as the agent sees it: the bot's own handle removed, the speaker on a closing line. */
function turnInputText({ message, botUserId }: { message: SlackInboundMessage; botUserId: string }): string {
  const text = message.text.replaceAll(`<@${botUserId}>`, '').trim();
  const speaker = message.userId === undefined ? '' : `— <@${message.userId}>`;
  return [text, speaker].filter(part => part !== '').join('\n\n') || '(empty message)';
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
    created_by_subject: triggerBotSubject(trigger),
    agent: { type: 'reference', id: agent.id, name: agent.name },
    source: { type: 'trigger', id: trigger.id, thread_ref: threadRef },
    metadata: { 'tfg.source': 'slack' },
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
  const { trigger, message, threadRef } = request;
  const notify = (text: string) => postChannelNotice({ trigger, message, text, logger: deps.logger });
  // Must not throw or await Slack: it runs inside the turn's event drain.
  const watchTurn = (event: TurnStreamingEvent): Promise<void> => {
    if (event.type === EventType.TURN_DONE && event.state.status === 'error') {
      deps.logger.warn('Slack: turn ended with an error', { trigger_id: trigger.id, message: event.state.message });
      void notify(TURN_FAILED_NOTICE);
    } else if (event.type === EventType.TURN_UPDATE && event.state.status === 'paused') {
      void notify(TURN_PAUSED_NOTICE);
    }
    return Promise.resolve();
  };

  try {
    await deps.threadLocks.runExclusive(`${trigger.id}:${threadRef}`, async () => {
      const session = await threadSession({ request, deps });
      await deps.triggerStore.upsertChannelThread({
        trigger_id: trigger.id,
        thread_ref: threadRef,
        session_id: session.session_id,
      });
      const turn = await startTurnInProcess({
        session,
        input: [{ type: 'user.message', content: turnInputText({ message, botUserId: trigger.manifest.bot_user_id }) }],
        // Continue from the thread's latest turn, cancelling it if it is still running.
        previous_turn_id: undefined,
        userRef: trigger.id,
        deps: execution,
        onEvent: watchTurn,
      });
      deps.logger.info('Slack: turn started', {
        trigger_id: trigger.id,
        session_id: session.session_id,
        turn_id: turn.id,
      });
    });
  } catch (error) {
    deps.logger.error('Slack: turn could not start', { trigger_id: trigger.id, ...extractErrorLogFields(error) });
    await notify(TURN_FAILED_NOTICE);
  }
}
