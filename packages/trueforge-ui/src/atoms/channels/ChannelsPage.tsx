'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState, type ComponentType } from 'react';

import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useChannelServer } from '../../server/ServerContext.js';
import type { Channel, ChannelStatus } from '../../server/types.js';
import { hasCreatedBySubject } from '../../utils/createdBySubject.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { CreatedByCell } from '../CreatedByCell.js';
import { EmptyScreen } from '../EmptyScreen.js';
import { cn } from '../lib/cn.js';
import { formatAbsoluteDateTime } from '../lib/dateFormat.js';
import { PageHeader } from '../PageHeader.js';
import { DataTable } from '../primitives/DataTable.js';
import { PopoverSelect } from '../primitives/PopoverSelect.js';
import SearchInput from '../primitives/SearchInput.js';
import { Skeleton } from '../primitives/Skeleton.js';
import { ChannelStatusBadge } from './ChannelStatusBadge.js';

export type ChannelsPageProps = {
  /** Agent details embed — list is scoped to this agent. */
  agentId: string;
};

const STATUS_FILTER_OPTIONS: Array<{ value: 'all' | ChannelStatus; label: string }> = [
  { value: 'all', label: 'All statuses' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
];

function channelStatus(channel: Channel): ChannelStatus {
  return channel.manifest.status ?? 'active';
}

function channelTypeLabel(channel: Channel): string {
  return channel.manifest.type === 'slack' ? 'Slack' : channel.manifest.type;
}

export function ChannelsPage({ agentId }: ChannelsPageProps) {
  const channelServer = useChannelServer();
  const queryClient = useServerQueryClient();
  const [nameQuery, setNameQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ChannelStatus>('all');

  const listQuery = useQuery(
    {
      queryKey: queryKeys.channels.list({ agentId }),
      queryFn: () => channelServer.listChannels({ agentId }),
      placeholderData: keepPreviousData,
    },
    queryClient,
  );

  const channels = useMemo(() => listQuery.data?.data ?? [], [listQuery.data?.data]);
  const error = listQuery.isError ? getErrorMessage(listQuery.error) : null;
  const showSkeleton = listQuery.isPending && listQuery.data == null;
  const showCreatedByColumn = hasCreatedBySubject(channels);

  const filtered = useMemo(() => {
    const q = nameQuery.trim().toLowerCase();
    return channels.filter(channel => {
      if (statusFilter !== 'all' && channelStatus(channel) !== statusFilter) return false;
      if (q === '') return true;
      return (
        channel.name.toLowerCase().includes(q) ||
        channel.manifest.appId.toLowerCase().includes(q) ||
        channelTypeLabel(channel).toLowerCase().includes(q)
      );
    });
  }, [channels, nameQuery, statusFilter]);

  const columns: ColumnDef<Channel>[] = useMemo(() => {
    const cols: ColumnDef<Channel>[] = [
      {
        accessorKey: 'name',
        header: 'Channel Name',
        sortingFn: 'alphanumeric',
        sortDescFirst: false,
        meta: { cellClassName: 'w-48 max-w-48' },
        cell: ({ row }) => <span className="text-text-primary block truncate font-medium">{row.original.name}</span>,
      },
      {
        id: 'type',
        header: 'Type',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="flex min-w-0 items-center gap-1.5 text-sm">
            <Icon name="message-circle" className="size-3.5 shrink-0" />
            <span className="truncate">{channelTypeLabel(row.original)}</span>
          </span>
        ),
      },
      {
        id: 'appId',
        header: 'App ID',
        enableSorting: false,
        meta: { cellClassName: 'w-40 max-w-40' },
        cell: ({ row }) => <span className="block truncate font-mono text-xs">{row.original.manifest.appId}</span>,
      },
      {
        id: 'status',
        header: 'Status',
        sortingFn: 'alphanumeric',
        sortDescFirst: false,
        accessorFn: row => channelStatus(row),
        cell: ({ row }) => <ChannelStatusBadge status={channelStatus(row.original)} />,
      },
    ];
    if (showCreatedByColumn) {
      cols.push({
        id: 'createdBy',
        header: 'Created by',
        enableSorting: false,
        cell: ({ row }) => <CreatedByCell subject={row.original.createdBySubject} />,
      });
    }
    cols.push({
      id: 'updatedAt',
      header: 'Updated',
      sortingFn: 'alphanumeric',
      sortDescFirst: true,
      accessorFn: row => row.updatedAt,
      cell: ({ row }) => {
        const updated = new Date(row.original.updatedAt);
        if (Number.isNaN(updated.getTime())) return <span className="text-text-secondary text-sm">—</span>;
        return <span className="text-text-secondary text-sm">{formatAbsoluteDateTime(updated)}</span>;
      },
    });
    return cols;
  }, [showCreatedByColumn]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-card-bg">
      <PageHeader
        end={
          <>
            <div className="w-full sm:w-60">
              <SearchInput query={nameQuery} setQuery={setNameQuery} placeholder="Search channels by name" />
            </div>
            <PopoverSelect
              value={statusFilter}
              onValueChange={setStatusFilter}
              options={STATUS_FILTER_OPTIONS}
              className="sm:w-40"
              aria-label="Filter by status"
            />
          </>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col">
        <div className={cn('min-h-0 flex-1 overflow-auto', error != null ? 'flex flex-col' : undefined)}>
          {showSkeleton ? (
            <div className="flex flex-col gap-2 py-1" role="status" aria-label="Loading channels">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-md" />
              ))}
            </div>
          ) : error != null ? (
            <div role="alert" className="flex flex-1 flex-col items-center justify-center">
              <EmptyScreen
                title="Couldn't load channels"
                description={error}
                className="h-auto min-h-0 flex-none py-0"
              />
            </div>
          ) : channels.length === 0 ? (
            <EmptyScreen
              title="No Channels Found"
              description="Connect a Slack app to reach this agent from a channel."
              className="min-h-full"
            />
          ) : filtered.length === 0 ? (
            <EmptyScreen
              title="No Channels Found"
              description="No channels match your filters."
              className="min-h-full"
            />
          ) : (
            <DataTable
              columns={columns}
              data={filtered}
              getRowId={channel => channel.id}
              className="min-w-200 bg-card-bg"
            />
          )}
        </div>
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ChannelsPage: ComponentType<ChannelsPageProps>;
  }
}
