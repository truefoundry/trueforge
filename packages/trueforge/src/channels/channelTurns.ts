import {
  EventType,
  type Sessions,
  type Subject,
  type TurnDoneEvent,
  type TurnStreamingEvent,
} from '@truefoundry/trueforge-core/agent-session';
import { extractErrorLogFields, type IChannelClient } from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import { beginTurnExecution, drainTurnEvents, type BeginTurnExecutionDeps } from '../apis/turns';
import type { AgentRecord } from '../db/agentStore';
import type { ChannelRecord, ChannelSubscriptionRecord, IChannelStore } from '../db/channelStore';
import { newId } from '../utils/id';

const TURN_FAILED_NOTICE = 'Something went wrong. Please try again in a moment.';

/** A channel client that also knows whether this turn has posted in a thread. */
export interface ChannelTurnClient extends IChannelClient {
  postedIn(threadRef: string): boolean;
}

/**
 * The identity channel turns run as and channel sessions are owned by: the channel's agent, so TrueFoundry
 * vends the agent's own access rather than a person's. Standalone agents have no TrueFoundry id.
 */
export function channelTurnSubject(agent: AgentRecord): Subject {
  return { subject_id: agent.external_id ?? agent.id, subject_type: 'agent', subject_display_name: agent.name };
}

type TurnEndState = TurnDoneEvent['state'];

function finalAnswerText(output: Extract<TurnEndState, { status: 'done' }>['output']): string {
  const content = output?.content;
  if (typeof content === 'string') {
    return content.trim();
  }
  return (content ?? [])
    .map(part => (part.type === 'text' ? part.text : ''))
    .join('')
    .trim();
}

/** Logs instead of throwing: a failed post must not fail the turn. */
async function postToThread({
  client,
  threadRef,
  markdown,
  logger,
}: {
  client: ChannelTurnClient;
  threadRef: string;
  markdown: string;
  logger: Logger;
}): Promise<void> {
  try {
    await client.postInThread({ thread_ref: threadRef, markdown });
  } catch (error) {
    logger.warn('Channel: could not post in the thread', { thread_ref: threadRef, ...extractErrorLogFields(error) });
  }
}

/**
 * A message that must be answered always gets something: the final answer when the agent never replied
 * with its tool, or a failure notice. A cancelled turn was replaced by a newer message, which answers instead.
 */
async function answerIfSilent({
  state,
  client,
  threadRef,
  logger,
}: {
  state: TurnEndState;
  client: ChannelTurnClient;
  threadRef: string;
  logger: Logger;
}): Promise<void> {
  if (state.status === 'error') {
    await postToThread({ client, threadRef, markdown: TURN_FAILED_NOTICE, logger });
    return;
  }
  if (state.status !== 'done' || client.postedIn(threadRef)) {
    return;
  }
  const answer = finalAnswerText(state.output);
  if (answer !== '') {
    await postToThread({ client, threadRef, markdown: answer, logger });
  }
}

/** Watches a channel turn's events; runs inside the drain, so it must not wait on the channel. */
export function channelTurnEventHandler({
  mustAnswer,
  client,
  threadRef,
  logger,
}: {
  mustAnswer: boolean;
  client: ChannelTurnClient;
  threadRef: string;
  logger: Logger;
}): (event: TurnStreamingEvent) => Promise<void> {
  return event => {
    if (mustAnswer && event.type === EventType.TURN_DONE) {
      void answerIfSilent({ state: event.state, client, threadRef, logger });
    }
    return Promise.resolve();
  };
}

/** The session subscribed to the thread, or a new session that is then subscribed to it. */
async function threadSession<TTransaction>({
  channel,
  agent,
  threadRef,
  subscription,
  sessions,
  channelStore,
}: {
  channel: ChannelRecord;
  agent: AgentRecord;
  threadRef: string;
  subscription: ChannelSubscriptionRecord | undefined;
  sessions: Sessions<TTransaction>;
  channelStore: Pick<IChannelStore<TTransaction>, 'createChannelSubscription'>;
}) {
  const tenant_id = channel.tenant_id;
  if (subscription !== undefined) {
    const subscribed = await sessions.get({ tenant_id, session_id: subscription.session_id });
    if (subscribed === undefined) {
      throw new Error(`Subscribed session ${subscription.session_id} not found`);
    }
    return subscribed;
  }
  const created = await sessions.create({
    tenant_id,
    session_id: newId(),
    external_id: null,
    created_by_subject: channelTurnSubject(agent),
    agent: { type: 'reference', id: agent.id, name: agent.name },
    metadata: { 'tfg.source': 'channel' },
  });
  const held = await channelStore.createChannelSubscription({
    tenant_id,
    channel_id: channel.id,
    thread_ref: threadRef,
    session_id: created.session_id,
  });
  if (held.session_id === created.session_id) {
    return created;
  }
  // Two first messages in a thread raced and the other subscribed its session first; continue that one so the
  // thread stays one conversation.
  return threadSession({ channel, agent, threadRef, subscription: held, sessions, channelStore });
}

/**
 * Starts a turn for one channel message on its thread's session. Chains to the session's last turn, cancelling it
 * if it is still running. The turn gets channel tools for the message's thread.
 */
export async function startChannelTurn<TTransaction>({
  channel,
  agent,
  threadRef,
  subscription,
  content,
  client,
  messageId,
  mustAnswer,
  sessions,
  channelStore,
  execution,
}: {
  channel: ChannelRecord;
  agent: AgentRecord;
  threadRef: string;
  subscription: ChannelSubscriptionRecord | undefined;
  /** The message as the agent sees it. */
  content: string;
  client: ChannelTurnClient;
  messageId: string;
  /** The message mentioned the agent or was a direct message, rather than a reply in a subscribed thread. */
  mustAnswer: boolean;
  sessions: Sessions<TTransaction>;
  channelStore: Pick<IChannelStore<TTransaction>, 'createChannelSubscription'>;
  execution: BeginTurnExecutionDeps<TTransaction>;
}): Promise<{ session_id: string; turn_id: string }> {
  const { logger } = execution;
  try {
    const session = await threadSession({ channel, agent, threadRef, subscription, sessions, channelStore });
    const { turn, drainInput } = await beginTurnExecution({
      session,
      input: [{ type: 'user.message', content }],
      previous_turn_id: 'auto',
      userRef: channelTurnSubject(agent).subject_id,
      deps: {
        ...execution,
        channelContext: {
          channels: [client],
          origin: { channel: client, thread_ref: threadRef, message_id: messageId },
        },
      },
    });
    void drainTurnEvents({
      ...drainInput,
      onEvent: channelTurnEventHandler({ mustAnswer, client, threadRef, logger }),
    });
    return { session_id: session.session_id, turn_id: turn.id };
  } catch (error) {
    if (mustAnswer) {
      await postToThread({ client, threadRef, markdown: TURN_FAILED_NOTICE, logger });
    }
    throw error;
  }
}
