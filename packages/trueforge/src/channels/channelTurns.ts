import type { Sessions, Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IChannelAdapter } from '@truefoundry/trueforge-core/core';
import { startTurnInProcess, type BeginTurnExecutionDeps } from '../apis/turns';
import type { AgentRecord } from '../db/agentStore';
import type { ChannelRecord, ChannelSubscriptionRecord, IChannelStore } from '../db/channelStore';
import { newId } from '../utils/id';

/**
 * The identity channel turns run as and channel sessions are owned by: the channel's agent, so TrueFoundry
 * vends the agent's own access rather than a person's. Standalone agents have no TrueFoundry id.
 */
export function channelTurnSubject(agent: AgentRecord): Subject {
  return { subject_id: agent.external_id ?? agent.id, subject_type: 'agent', subject_display_name: agent.name };
}

/** The model names the thread, so the agent may act only in threads its session is subscribed to. */
function subscribedThreadsOnly<TTransaction>({
  adapter,
  channel,
  sessionId,
  channelStore,
}: {
  adapter: IChannelAdapter;
  channel: ChannelRecord;
  sessionId: string;
  channelStore: Pick<IChannelStore<TTransaction>, 'getChannelSubscription'>;
}): IChannelAdapter {
  const requireSubscribed = async (threadRef: string) => {
    const subscription = await channelStore.getChannelSubscription({
      tenant_id: channel.tenant_id,
      channel_id: channel.id,
      thread_ref: threadRef,
    });
    if (subscription?.session_id !== sessionId) {
      throw new Error(`This conversation does not follow thread ${threadRef}.`);
    }
  };
  return {
    reply: async input => {
      await requireSubscribed(input.thread_ref);
      await adapter.reply(input);
    },
    react: async input => {
      await requireSubscribed(input.thread_ref);
      await adapter.react(input);
    },
    fetchMessages: async input => {
      await requireSubscribed(input.thread_ref);
      return adapter.fetchMessages(input);
    },
  };
}

/** The session subscribed to the thread, or a new session that is then subscribed to it. */
async function getOrCreateThreadSession<TTransaction>({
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
  channelStore: Pick<IChannelStore<TTransaction>, 'getOrCreateChannelSubscription'>;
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
  const held = await channelStore.getOrCreateChannelSubscription({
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
  return getOrCreateThreadSession({ channel, agent, threadRef, subscription: held, sessions, channelStore });
}

// TODO: share one turn-trigger interface with schedules once schedule turns get channel tools.
/**
 * Starts a turn for one channel message on its thread's session. Chains to the session's last turn, cancelling it
 * if it is still running. The turn gets channel tools for the threads its session is subscribed to.
 */
export async function startChannelTurn<TTransaction>({
  channel,
  agent,
  threadRef,
  subscription,
  content,
  adapter,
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
  adapter: IChannelAdapter;
  sessions: Sessions<TTransaction>;
  channelStore: Pick<IChannelStore<TTransaction>, 'getOrCreateChannelSubscription' | 'getChannelSubscription'>;
  execution: BeginTurnExecutionDeps<TTransaction>;
}): Promise<{ session_id: string; turn_id: string }> {
  const session = await getOrCreateThreadSession({ channel, agent, threadRef, subscription, sessions, channelStore });
  const turn = await startTurnInProcess({
    session,
    input: [{ type: 'user.message', content }],
    previous_turn_id: 'auto',
    userRef: channelTurnSubject(agent).subject_id,
    deps: {
      ...execution,
      channelAdapter: subscribedThreadsOnly({ adapter, channel, sessionId: session.session_id, channelStore }),
    },
  });
  return { session_id: session.session_id, turn_id: turn.id };
}
