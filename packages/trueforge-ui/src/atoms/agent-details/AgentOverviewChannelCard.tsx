'use client';

import { useQuery } from '@tanstack/react-query';

import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { isChannelsChromeEnabled } from '../../server/serverChrome.js';
import { useOptionalChannelServer } from '../../server/ServerContext.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { channelTypeIcon } from '../channels/channelTypeIcon.js';

export type AgentOverviewChannelCardProps = {
  agentId: string;
};

export function AgentOverviewChannelCard({ agentId }: AgentOverviewChannelCardProps) {
  const AgentOverviewCard = useSlot('AgentOverviewCard');
  const ChannelStatusBadge = useSlot('ChannelStatusBadge');
  const channelServer = useOptionalChannelServer();
  const queryClient = useServerQueryClient();
  const enabled = isChannelsChromeEnabled({ channels: channelServer });
  const listParams = { agentIds: [agentId] };
  const listQuery = useQuery(
    {
      queryKey: queryKeys.channels.list(listParams),
      queryFn: () => {
        if (channelServer == null) return Promise.reject(new Error('Channels server is not configured.'));
        return channelServer.listChannels(listParams);
      },
      enabled,
    },
    queryClient,
  );

  const channels = listQuery.data?.data ?? [];
  // Viewers who cannot manage the agent often get an empty list even when a channel exists.
  if (!enabled || channels.length === 0) return null;

  return (
    <AgentOverviewCard title="Chat Channel" icon="radio" count={channels.length}>
      <ul className="flex flex-col gap-1.5">
        {channels.map(channel => (
          <li key={channel.id} className="flex min-w-0 items-center gap-1.5 text-xs">
            <Icon name={channelTypeIcon(channel.manifest.type)} className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate text-text-primary">{channel.manifest.appId}</span>
            <ChannelStatusBadge status={channel.status} />
          </li>
        ))}
      </ul>
    </AgentOverviewCard>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentOverviewChannelCard: typeof AgentOverviewChannelCard;
  }
}
