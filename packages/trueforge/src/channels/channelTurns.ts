import type { Sessions, Subject } from '@truefoundry/trueforge-core/agent-session';
import { beginTurnExecution, drainTurnEvents, type BeginTurnExecutionDeps } from '../apis/turns';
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
 * if it is still running.
 */
export async function startChannelTurn<TTransaction>({
  channel,
  agent,
  threadRef,
  subscription,
  content,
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
  sessions: Sessions<TTransaction>;
  channelStore: Pick<IChannelStore<TTransaction>, 'createChannelSubscription'>;
  execution: BeginTurnExecutionDeps<TTransaction>;
}): Promise<{ session_id: string; turn_id: string }> {
  const session = await threadSession({ channel, agent, threadRef, subscription, sessions, channelStore });
  const { turn, drainInput } = await beginTurnExecution({
    session,
    input: [{ type: 'user.message', content }],
    previous_turn_id: 'auto',
    userRef: channelTurnSubject(agent).subject_id,
    deps: execution,
  });
  void drainTurnEvents(drainInput);
  return { session_id: session.session_id, turn_id: turn.id };
}
