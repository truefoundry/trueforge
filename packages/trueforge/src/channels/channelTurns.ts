import type { Sessions, Subject, UserInputPolicy } from '@truefoundry/trueforge-core/agent-session';
import type { AgentRecord } from '../db/agentStore';
import type { ChannelRecord, ChannelSubscriptionRecord, IChannelStore } from '../db/channelStore';
import type { TriggeredTurn } from '../runtime/triggeredTurn';
import { newId } from '../utils/id';

/** A channel cannot show approval, sign-in or question prompts. */
export const CHANNEL_USER_INPUT_POLICY: UserInputPolicy = {
  approval_auto_response: {
    status: 'deny',
    reason:
      'This tool needs human approval, which cannot be given in a channel, so it was not run. ' +
      'The Agent must not retry it or ask the user to approve it. The Agent continues without it if it can. ' +
      'If it hits a roadblock without it, the Agent must tell the user this action cannot be done from a channel, ' +
      'then stop.',
  },
  mcp_auth_auto_response: {
    status: 'deny',
    reason:
      'This MCP server is not authenticated, and sign-in cannot be requested in a channel. ' +
      'The Agent must not retry it. The Agent continues without it if it can. If it hits a roadblock without it, ' +
      'the Agent must tell the user this server needs to be authenticated, then stop.',
  },
  ask_user_questions: false,
};

/**
 * The identity channel turns run as and channel sessions are owned by: the channel's agent, so TrueFoundry
 * vends the agent's own access rather than a person's. Standalone agents have no TrueFoundry id.
 */
export function channelTurnSubject(agent: AgentRecord): Subject {
  return { subject_id: agent.external_id ?? agent.id, subject_type: 'agent', subject_display_name: agent.name };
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
  channelStore: IChannelStore<TTransaction>;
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

/** Prepares a turn for one channel message on its thread's session, continuing the session's last turn. */
export async function prepareChannelTurn<TTransaction>({
  channel,
  agent,
  threadRef,
  subscription,
  content,
  sessions,
  channelStore,
}: {
  channel: ChannelRecord;
  agent: AgentRecord;
  threadRef: string;
  subscription: ChannelSubscriptionRecord | undefined;
  /** The message as the agent sees it. */
  content: string;
  sessions: Sessions<TTransaction>;
  channelStore: IChannelStore<TTransaction>;
}): Promise<TriggeredTurn<TTransaction>> {
  return {
    session: await getOrCreateThreadSession({ channel, agent, threadRef, subscription, sessions, channelStore }),
    input: [{ type: 'user.message', content }],
    previous_turn_id: 'auto',
    userRef: channelTurnSubject(agent).subject_id,
    userInputPolicy: CHANNEL_USER_INPUT_POLICY,
  };
}
