import type { Sessions, Subject } from '@truefoundry/trueforge-core/agent-session';
import { beginTurnExecution, drainTurnEvents, type BeginTurnExecutionDeps } from '../apis/turns';
import type { AgentRecord } from '../db/agentStore';
import type { ChannelRecord, ChannelThreadRecord, IChannelStore } from '../db/channelStore';

/**
 * The identity channel turns run as and channel sessions are owned by: the channel's agent, so TrueFoundry
 * vends the agent's own access rather than a person's. Standalone agents have no TrueFoundry id.
 */
export function channelTurnSubject(agent: AgentRecord): Subject {
  return { subject_id: agent.external_id ?? agent.id, subject_type: 'agent', subject_display_name: agent.name };
}

/**
 * Starts a turn for one channel message on its thread's session: the subscribed session, or a new one that is
 * then subscribed to the thread. Chains to the session's last turn, cancelling it if it is still running.
 */
export async function startChannelTurn<TTransaction>({
  channel,
  agent,
  threadRef,
  subscribed,
  content,
  sessions,
  channelStore,
  execution,
}: {
  channel: ChannelRecord;
  agent: AgentRecord;
  threadRef: string;
  subscribed: ChannelThreadRecord | undefined;
  /** The message as the agent sees it. */
  content: string;
  sessions: Sessions<TTransaction>;
  channelStore: Pick<IChannelStore<TTransaction>, 'subscribeChannelThread'>;
  execution: BeginTurnExecutionDeps<TTransaction>;
}): Promise<{ session_id: string; turn_id: string }> {
  const subject = channelTurnSubject(agent);
  const existing =
    subscribed === undefined
      ? undefined
      : await sessions.get({ tenant_id: channel.tenant_id, session_id: subscribed.session_id });
  const session =
    existing ??
    (
      await sessions.getOrCreateByExternalId({
        tenant_id: channel.tenant_id,
        external_id: `${channel.id}:${threadRef}`,
        created_by_subject: subject,
        agent: { type: 'reference', id: agent.id, name: agent.name },
        source: { type: 'channel', id: channel.id, thread_ref: threadRef },
        metadata: { 'tfg.source': 'channel' },
      })
    ).session;
  if (existing === undefined) {
    await channelStore.subscribeChannelThread({
      channel_id: channel.id,
      thread_ref: threadRef,
      session_id: session.session_id,
    });
  }
  const { turn, drainInput } = await beginTurnExecution({
    session,
    input: [{ type: 'user.message', content }],
    previous_turn_id: 'auto',
    userRef: subject.subject_id,
    deps: execution,
  });
  void drainTurnEvents(drainInput);
  return { session_id: session.session_id, turn_id: turn.id };
}
