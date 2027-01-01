import type { SessionHandle } from '@truefoundry/trueforge-core/agent-session';
import type { IChannelAdapter } from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import type { IAgentStore } from '../db/agentStore';
import type { IChannelStore } from '../db/channelStore';
import type { ISecretStore } from '../db/secretStore';
import { SlackChannelAdapter } from './slack/slackChannelAdapter';

/** Acts in the session agent's active channel for this session; undefined when the agent has none. */
export async function sessionChannelAdapter<TTransaction>({
  session,
  agentStore,
  channelStore,
  secretStore,
  logger,
}: {
  session: SessionHandle<TTransaction>;
  agentStore: IAgentStore;
  channelStore: IChannelStore<TTransaction>;
  secretStore: Pick<ISecretStore, 'getSecretValue'>;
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
  return new SlackChannelAdapter({ channel, sessionId: session.session_id, channelStore, secretStore, logger });
}
