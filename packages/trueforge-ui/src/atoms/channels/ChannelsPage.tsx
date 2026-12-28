'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { useResourcePermissions } from '../../hooks/useResourcePermissions.js';
import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useChannelServer } from '../../server/ServerContext.js';
import { SLACK_CHANNEL_TYPE, type Channel, type ChannelStatus } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import {
  CHANNEL_SHARE_CHANGE_EVENT,
  readChannelShareSearch,
  replaceChannelShareSearch,
} from '../../utils/channelShareUrl.js';
import { hasCreatedBySubject } from '../../utils/createdBySubject.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { CreatedByCell } from '../CreatedByCell.js';
import { EmptyScreen } from '../EmptyScreen.js';
import { auiButtonClass } from '../lib/buttonClasses.js';
import { cn } from '../lib/cn.js';
import { formatAbsoluteDateTime } from '../lib/dateFormat.js';
import { PageHeader } from '../PageHeader.js';
import { Button } from '../primitives/Button.js';
import ConfirmDialog from '../primitives/ConfirmDialog.js';
import { DataTable } from '../primitives/DataTable.js';
import { DropdownMenu, DropdownMenuItem } from '../primitives/DropdownMenu.js';
import { PopoverSelect } from '../primitives/PopoverSelect.js';
import SearchInput from '../primitives/SearchInput.js';
import { Skeleton } from '../primitives/Skeleton.js';
import { Tooltip } from '../primitives/Tooltip.js';
import { channelTypeIcon } from './channelTypeIcon.js';

export type ChannelsPageProps = {
  /** Agent details embed — list is scoped to this agent. */
  agentId: string;
};

type DrawerState = { kind: 'closed' } | { kind: 'create' } | { kind: 'edit'; channel: Channel };

const STATUS_FILTER_OPTIONS: Array<{ value: 'all' | ChannelStatus; label: string }> = [
  { value: 'all', label: 'All statuses' },
  { value: 'active', label: 'Live' },
  { value: 'paused', label: 'Paused' },
];

const EMPTY_CHANNELS: Channel[] = [];
const ALREADY_CONNECTED = 'You can add only one Slack channel to an agent right now.';

const TOGGLE_COPY: Record<
  ChannelStatus,
  { nextStatus: ChannelStatus; title: string; description: string; confirmLabel: string; errorFallback: string }
> = {
  active: {
    nextStatus: 'paused',
    title: 'Pause chat channel?',
    description: 'The bot will stop receiving messages from this channel until you resume it.',
    confirmLabel: 'Pause channel',
    errorFallback: 'Could not pause the chat channel.',
  },
  paused: {
    nextStatus: 'active',
    title: 'Resume chat channel?',
    description: 'The bot will start receiving and responding to messages from this channel again.',
    confirmLabel: 'Resume channel',
    errorFallback: 'Could not resume the chat channel.',
  },
};

function channelTypeLabel(channel: Channel): string {
  return channel.manifest.type === SLACK_CHANNEL_TYPE ? 'Slack' : channel.manifest.type;
}

function ChannelRowActions({
  channel,
  canManage,
  onEdit,
  onTogglePause,
  onDelete,
}: {
  channel: Channel;
  canManage: boolean;
  onEdit: () => void;
  onTogglePause: () => void;
  onDelete: () => void;
}) {
  const PermissionGuard = useSlot('PermissionGuard');
  return (
    <DropdownMenu
      align="end"
      trigger={
        <button
          type="button"
          className={auiButtonClass({ variant: 'ghost', size: 'icon', className: 'h-8 w-6' })}
          aria-label={`Actions for ${channel.manifest.appId}`}
        >
          <Icon name="ellipsis-vertical" />
        </button>
      }
    >
      <PermissionGuard allowed={canManage}>
        <DropdownMenuItem onClick={onEdit}>
          <Icon name="pencil" className="size-3.5" />
          Edit
        </DropdownMenuItem>
      </PermissionGuard>
      <PermissionGuard allowed={canManage}>
        <DropdownMenuItem onClick={onTogglePause}>
          <Icon name={channel.status === 'active' ? 'pause' : 'play'} className="size-3.5" />
          {channel.status === 'active' ? 'Pause' : 'Resume'}
        </DropdownMenuItem>
      </PermissionGuard>
      <PermissionGuard allowed={canManage}>
        <DropdownMenuItem className="text-failure-bg focus:text-failure-bg" onClick={onDelete}>
          <Icon name="trash" className="size-3.5" />
          Delete
        </DropdownMenuItem>
      </PermissionGuard>
    </DropdownMenu>
  );
}

function initialDrawerState(): DrawerState {
  return readChannelShareSearch(window.location.search).isNew ? { kind: 'create' } : { kind: 'closed' };
}

export function ChannelsPage({ agentId }: ChannelsPageProps) {
  const channelServer = useChannelServer();
  const queryClient = useServerQueryClient();
  const track = useTrackAnalytics();
  const ChannelStatusBadge = useSlot('ChannelStatusBadge');
  const ChannelFormDrawer = useSlot('ChannelFormDrawer');
  const PermissionGuard = useSlot('PermissionGuard');
  const [nameQuery, setNameQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ChannelStatus>('all');
  const [drawer, setDrawer] = useState<DrawerState>(initialDrawerState);
  const [pendingDelete, setPendingDelete] = useState<Channel | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [pendingToggle, setPendingToggle] = useState<Channel | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);
  const didConsumeIsNewRef = useRef(false);

  const { allows: allowsAgent, loading: permissionsLoading } = useResourcePermissions({
    resourceType: 'agent',
    resourceIds: [agentId],
  });
  const canManage = allowsAgent(agentId, 'MANAGE');

  const listParams = useMemo(() => ({ agentIds: [agentId] }), [agentId]);
  const listQuery = useQuery(
    {
      queryKey: queryKeys.channels.list(listParams),
      queryFn: () => channelServer.listChannels(listParams),
      placeholderData: keepPreviousData,
    },
    queryClient,
  );

  const channels = listQuery.data?.data ?? EMPTY_CHANNELS;
  const error = listQuery.isError ? getErrorMessage(listQuery.error) : null;
  const showSkeleton = listQuery.isPending && listQuery.data == null;
  const showCreatedByColumn = hasCreatedBySubject(channels);
  const hasSlackChannel = channels.some(channel => channel.manifest.type === SLACK_CHANNEL_TYPE);
  const canCreate = canManage && !hasSlackChannel && !showSkeleton;

  const invalidateChannelQueries = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.channels.all() });
  }, [queryClient]);

  useEffect(() => {
    if (didConsumeIsNewRef.current) return;
    if (!readChannelShareSearch(window.location.search).isNew) return;
    didConsumeIsNewRef.current = true;
    replaceChannelShareSearch({ isNew: null });
  }, []);

  useEffect(() => {
    const onShareChange = () => {
      if (!readChannelShareSearch(window.location.search).isNew) return;
      replaceChannelShareSearch({ isNew: null });
      setDrawer({ kind: 'create' });
    };
    window.addEventListener(CHANNEL_SHARE_CHANGE_EVENT, onShareChange);
    return () => window.removeEventListener(CHANNEL_SHARE_CHANGE_EVENT, onShareChange);
  }, []);

  // The link opens the drawer before access is known; close it only once both reads settle.
  useEffect(() => {
    if (drawer.kind !== 'create') return;
    if (canManage && !hasSlackChannel) return;
    if (listQuery.isPending || permissionsLoading) return;
    setDrawer({ kind: 'closed' });
  }, [canManage, drawer.kind, hasSlackChannel, listQuery.isPending, permissionsLoading]);

  const filtered = useMemo(() => {
    const q = nameQuery.trim().toLowerCase();
    return channels.filter(channel => {
      if (statusFilter !== 'all' && channel.status !== statusFilter) return false;
      if (q === '') return true;
      return (
        channel.manifest.appId.toLowerCase().includes(q) ||
        channel.manifest.teamId.toLowerCase().includes(q) ||
        channelTypeLabel(channel).toLowerCase().includes(q)
      );
    });
  }, [channels, nameQuery, statusFilter]);

  const handleToggleRequest = (channel: Channel) => {
    if (!canManage) return;
    setToggleError(null);
    setPendingToggle(channel);
  };

  const handleToggleCancel = () => {
    if (toggleBusy) return;
    setPendingToggle(null);
    setToggleError(null);
  };

  const handleTogglePause = async (channel: Channel) => {
    if (!canManage) return;
    const { nextStatus, errorFallback } = TOGGLE_COPY[channel.status];
    setToggleBusy(true);
    setToggleError(null);
    try {
      await channelServer.updateChannel({
        id: channel.id,
        manifest: channel.manifest,
        status: nextStatus,
      });
      await invalidateChannelQueries();
      track(AnalyticsEvents.Channel.TOGGLED, {
        channel_id: channel.id,
        agent_id: channel.agentId,
        next_status: nextStatus,
      });
      setPendingToggle(null);
    } catch (caught) {
      setToggleError(getErrorMessage(caught, errorFallback));
    } finally {
      setToggleBusy(false);
    }
  };

  const handleDelete = async (channel: Channel) => {
    if (!canManage) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await channelServer.deleteChannel({ id: channel.id });
      await invalidateChannelQueries();
      track(AnalyticsEvents.Channel.DELETED, { channel_id: channel.id, agent_id: channel.agentId });
      setPendingDelete(null);
    } catch (caught) {
      setDeleteError(getErrorMessage(caught, 'Could not delete the chat channel.'));
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleCreateClick = () => {
    if (!canCreate) return;
    setDrawer({ kind: 'create' });
  };

  const handleDeleteCancel = () => {
    if (deleteBusy) return;
    setPendingDelete(null);
    setDeleteError(null);
  };

  const columns: ColumnDef<Channel>[] = (() => {
    const cols: ColumnDef<Channel>[] = [
      {
        id: 'type',
        header: 'Channel',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="flex min-w-0 items-center gap-1.5 text-sm">
            <Icon name={channelTypeIcon(row.original.manifest.type)} className="size-3.5 shrink-0" />
            <span className="truncate">{channelTypeLabel(row.original)}</span>
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        sortingFn: 'alphanumeric',
        sortDescFirst: false,
        accessorFn: row => row.status,
        cell: ({ row }) => <ChannelStatusBadge status={row.original.status} />,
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
    cols.push(
      {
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
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        enableResizing: false,
        meta: { cellClassName: 'text-right', cellStopPropagation: true },
        cell: ({ row }) => {
          const channel = row.original;
          return (
            <ChannelRowActions
              channel={channel}
              canManage={canManage}
              onEdit={() => {
                if (canManage) setDrawer({ kind: 'edit', channel });
              }}
              onTogglePause={() => handleToggleRequest(channel)}
              onDelete={() => {
                if (!canManage) return;
                setDeleteError(null);
                setPendingDelete(channel);
              }}
            />
          );
        },
      },
    );
    return cols;
  })();

  const createButton = (
    <Button.Primary type="button" disabled={!canCreate} onClick={handleCreateClick}>
      <Icon name="plus" className="size-3.5" />
      New Chat Channel
    </Button.Primary>
  );

  let createControl = createButton;
  if (!canManage) {
    createControl = <PermissionGuard allowed={false}>{createButton}</PermissionGuard>;
  } else if (hasSlackChannel) {
    createControl = (
      <Tooltip content={ALREADY_CONNECTED} side="bottom">
        <span className="inline-flex">{createButton}</span>
      </Tooltip>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-card-bg">
      <PageHeader
        end={
          <>
            <div className="w-full sm:w-60">
              <SearchInput query={nameQuery} setQuery={setNameQuery} placeholder="Search chat channels" />
            </div>
            <PopoverSelect
              value={statusFilter}
              onValueChange={setStatusFilter}
              options={STATUS_FILTER_OPTIONS}
              className="sm:w-40"
              aria-label="Filter by status"
            />
            {createControl}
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
                title="Couldn't load chat channels"
                description={error}
                className="h-auto min-h-0 flex-none py-0"
              />
            </div>
          ) : channels.length === 0 ? (
            <EmptyScreen
              title="No Chat Channels Found"
              description="Connect Slack to let people talk to this agent."
              className="min-h-full"
            />
          ) : filtered.length === 0 ? (
            <EmptyScreen
              title="No Chat Channels Found"
              description="No chat channels match your filters."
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

      {drawer.kind === 'create' ? (
        <ChannelFormDrawer
          open
          mode="create"
          agentId={agentId}
          onOpenChange={open => {
            if (!open) setDrawer({ kind: 'closed' });
          }}
          onSaved={() => {
            void invalidateChannelQueries();
          }}
        />
      ) : null}
      {drawer.kind === 'edit' ? (
        <ChannelFormDrawer
          open
          mode="edit"
          agentId={agentId}
          channel={drawer.channel}
          onOpenChange={open => {
            if (!open) setDrawer({ kind: 'closed' });
          }}
          onSaved={() => {
            void invalidateChannelQueries();
          }}
        />
      ) : null}
      {pendingToggle != null ? (
        <ConfirmDialog
          title={TOGGLE_COPY[pendingToggle.status].title}
          description={
            <>
              {TOGGLE_COPY[pendingToggle.status].description}
              {toggleError ? (
                <span role="alert" className="mt-2 block text-failure-bg">
                  {toggleError}
                </span>
              ) : null}
            </>
          }
          confirmLabel={TOGGLE_COPY[pendingToggle.status].confirmLabel}
          confirmVariant="primary"
          busy={toggleBusy}
          onCancel={handleToggleCancel}
          onConfirm={() => void handleTogglePause(pendingToggle)}
        />
      ) : null}
      {pendingDelete != null ? (
        <ConfirmDialog
          title="Delete chat channel?"
          description="Slack will stop reaching this agent. This cannot be undone."
          confirmLabel="Delete"
          busy={deleteBusy}
          error={deleteError}
          onCancel={handleDeleteCancel}
          onConfirm={() => void handleDelete(pendingDelete)}
        />
      ) : null}
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ChannelsPage: ComponentType<ChannelsPageProps>;
  }
}
