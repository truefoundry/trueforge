import type { SessionHandle } from '@truefoundry/trueforge-core/agent-session';
import type { IChannelAdapter } from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import type { IAgentStore } from '../db/agentStore';
import type { ChannelRecord, IChannelStore } from '../db/channelStore';
import { SlackChannelAdapter } from './slack/slackChannelAdapter';

/** The model names the thread, so it may act only in threads its session follows; the session follows threads it starts. */
function sessionThreadsOnly<TTransaction>({
  adapter,
  channel,
  sessionId,
  channelStore,
}: {
  adapter: IChannelAdapter;
  channel: ChannelRecord;
  sessionId: string;
  channelStore: IChannelStore<TTransaction>;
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
    listDestinations: () => adapter.listDestinations(),
    startThread: async input => {
      const posted = await adapter.startThread(input);
      await channelStore.getOrCreateChannelSubscription({
        tenant_id: channel.tenant_id,
        channel_id: channel.id,
        thread_ref: posted.thread_ref,
        session_id: sessionId,
      });
      return posted;
    },
  };
}

/** Acts in the session agent's active channel for this session; undefined when the agent has none. */
export async function sessionChannelAdapter<TTransaction>({
  session,
  agentStore,
  channelStore,
  logger,
}: {
  session: SessionHandle<TTransaction>;
  agentStore: IAgentStore;
  channelStore: IChannelStore<TTransaction>;
  logger: Logger;
}): Promise<IChannelAdapter | undefined> {
  const agent = session.record.agent;
  if (agent.type !== 'reference') {
    return undefined;
  }
  const agentName = agent.name ?? (await agentStore.getAgent({ tenant_id: session.tenant_id, id: agent.id }))?.name;
  if (agentName === undefined) {
    return undefined;
  }
  // An agent has at most one channel per type, and Slack is the only type.
  const { data } = await channelStore.listChannels({
    tenant_id: session.tenant_id,
    agent_names: [agentName],
    created_by_or_agent_ids: undefined,
    limit: 1,
    page_token: undefined,
  });
  const channel = data.find(record => record.status === 'active');
  if (channel === undefined) {
    return undefined;
  }
  return sessionThreadsOnly({
    adapter: new SlackChannelAdapter({ botToken: channel.manifest.bot_token, logger }),
    channel,
    sessionId: session.session_id,
    channelStore,
  });
}
