'use client';

import { Icon } from '../icons/Icon.js';
import type { Channel } from '../server/types.js';
import { channelTypeIcon } from './channels/channelTypeIcon.js';
import { Button } from './primitives/Button.js';

export type AgentChannelSummary = {
  channels: Channel[];
};

export type AgentLibraryChannelCellProps = {
  summary: AgentChannelSummary | null | undefined;
  agentName: string;
  canManageAgent: boolean;
  onOpen?: () => void;
  onCreate?: () => void;
  alwaysShowAdd?: boolean;
};

export function AgentLibraryChannelCell({
  summary,
  agentName,
  canManageAgent,
  onOpen,
  onCreate,
  alwaysShowAdd = false,
}: AgentLibraryChannelCellProps) {
  if (summary === undefined) return null;
  if (summary == null) {
    return (
      <span className="text-text-secondary text-sm" aria-label={`Chat channel unavailable for ${agentName}`}>
        —
      </span>
    );
  }
  if (summary.channels.length > 0) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        {summary.channels.map(channel => {
          const live = channel.status === 'active';
          const label =
            summary.channels.length === 1
              ? `Open chat channel for ${agentName}`
              : `Open chat channel ${channel.manifest.appId} for ${agentName}`;
          return (
            <button
              key={channel.id}
              type="button"
              aria-label={label}
              className="inline-flex min-w-0 cursor-pointer items-center gap-1.5"
              onClick={onOpen}
              disabled={onOpen == null}
            >
              <Icon name={channelTypeIcon(channel.manifest.type)} className="size-3.5 shrink-0" />
              <span className="max-w-28 truncate text-sm text-text-primary">{channel.manifest.appId}</span>
              <span
                aria-hidden
                className={`size-1.5 shrink-0 rounded-full ${live ? 'bg-emerald-500' : 'bg-amber-500'}`}
              />
              <span className="sr-only">{live ? 'Live' : 'Paused'}</span>
            </button>
          );
        })}
      </div>
    );
  }
  if (!canManageAgent) {
    return <span className="text-text-secondary text-sm">-</span>;
  }
  return (
    <>
      {alwaysShowAdd ? null : (
        <span aria-hidden className="text-text-secondary text-sm md:group-hover:hidden">
          -
        </span>
      )}
      <Button.Ghost
        type="button"
        size="small"
        aria-label={`Add chat channel for ${agentName}`}
        className={alwaysShowAdd ? 'inline-flex' : 'hidden md:group-hover:inline-flex'}
        onClick={onCreate}
        disabled={onCreate == null}
      >
        <Icon name="plus" className="size-3.5 shrink-0" />
        Add
      </Button.Ghost>
    </>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentLibraryChannelCell: typeof AgentLibraryChannelCell;
  }
}
