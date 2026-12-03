'use client';

import { useState, type ReactNode } from 'react';

import { Icon } from '../../icons/Icon.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { createdByLabel } from '../../utils/createdBySubject.js';
import { formatSessionListMetrics } from '../../utils/sessionDisplayFormat.js';
import { getUserInitials } from '../UserAvatar.js';
import { StatusDot } from '../agent-chat/StatusDot.js';
import { auiButtonClass } from '../lib/buttonClasses.js';
import { cn } from '../lib/cn.js';
import { formatAbsoluteDateTime } from '../lib/dateFormat.js';
import {
  formatRelativeShort,
  isPausedTurnStatus,
  isRunningTurnStatus,
  lastTurnStatusDotClass,
  lastTurnStatusLabel,
} from '../lib/threadListMeta.js';
import { Avatar, AvatarFallback } from '../primitives/Avatar.js';
import { DropdownMenu, DropdownMenuItem } from '../primitives/DropdownMenu.js';
import { ShellLink } from '../primitives/ShellLink.js';
import { Tooltip } from '../primitives/Tooltip.js';
import type { AgentSessionListRowProps } from './types.js';

function SessionSelectSurface({
  href,
  onSelect,
  className,
  children,
}: {
  href?: string;
  onSelect: () => void;
  className: string;
  children: ReactNode;
}) {
  if (href != null) {
    return (
      <ShellLink href={href} onNavigate={onSelect} className={className}>
        {children}
      </ShellLink>
    );
  }
  return (
    <button type="button" onClick={onSelect} className={className}>
      {children}
    </button>
  );
}

export function AgentSessionListRow({
  title,
  agentName,
  scheduleId,
  lastActivityAt,
  lastTurnStatus,
  metrics,
  createdBySubject,
  active,
  onSelect,
  href,
  onRequestDelete,
  canDelete = true,
  onOpenSchedule,
  loadScheduleName,
}: AgentSessionListRowProps) {
  const PermissionGuard = useSlot('PermissionGuard');
  const [scheduleName, setScheduleName] = useState<{ status: 'idle' | 'loading' | 'done'; name: string | null }>({
    status: 'idle',
    name: null,
  });
  // Idle counts as loading when a loader exists so the first paint on hover doesn't flash an empty row.
  const scheduleNameLoading =
    scheduleName.status === 'loading' || (scheduleName.status === 'idle' && loadScheduleName != null);
  const resolveScheduleName = () => {
    if (scheduleName.status !== 'idle' || loadScheduleName == null || scheduleId == null) return;
    setScheduleName({ status: 'loading', name: null });
    void loadScheduleName(scheduleId).then(name => setScheduleName({ status: 'done', name }));
  };
  const activityAt = new Date(lastActivityAt);
  const relative = formatRelativeShort(activityAt);
  const absolute = formatAbsoluteDateTime(activityAt);
  const subjectLabel = createdBySubject != null ? createdByLabel(createdBySubject) : null;
  const subjectInitials = subjectLabel != null ? getUserInitials(subjectLabel) || '?' : null;
  const statusDotClass = lastTurnStatusDotClass({ status: lastTurnStatus, activityAt });
  const failed = lastTurnStatus === 'error';
  const statusLabel = lastTurnStatusLabel(lastTurnStatus);
  const running = isRunningTurnStatus(lastTurnStatus);
  const paused = isPausedTurnStatus(lastTurnStatus);

  return (
    <div
      data-active={active || undefined}
      className={cn(
        'group flex w-full flex-col border-b border-border transition-colors',
        active ? 'bg-dropdown-selected-item-bg' : 'hover:bg-ghost-button-hover',
      )}
    >
      <div className="flex items-center gap-2 px-4 pt-3">
        <SessionSelectSurface
          {...(href == null ? {} : { href })}
          onSelect={onSelect}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <span className={cn('truncate text-sm font-medium text-text-primary', running && 'aui-text-shimmer')}>
            {title}
          </span>
          {statusDotClass != null ? (
            <span data-slot="session-status-dot" className="inline-flex shrink-0 items-center">
              <StatusDot className="size-1.5" colorClassName={statusDotClass} pulse={paused} />
            </span>
          ) : failed ? (
            <span
              data-slot="session-status-failed"
              className="inline-flex shrink-0 items-center text-failure-bg"
              aria-hidden
            >
              <Icon name="circle-exclamation-point" className="size-3.5" />
            </span>
          ) : null}
          {statusLabel != null ? <span className="sr-only">{statusLabel}</span> : null}
          {scheduleId != null ? (
            <Tooltip
              triggerClassName="shrink-0 items-center"
              content={
                <span className="flex flex-col items-start gap-0.5">
                  <span className="font-medium">Scheduled Run</span>
                  {scheduleNameLoading || scheduleName.name != null ? (
                    <span className="flex items-center gap-1.5">
                      <span className="text-text-secondary">Schedule name:</span>
                      {scheduleName.name != null ? (
                        <>
                          <span>{scheduleName.name}</span>
                          {onOpenSchedule != null ? (
                            <button
                              type="button"
                              aria-label={`View schedule ${scheduleName.name}`}
                              className="text-primary-button-bg inline-flex shrink-0 cursor-pointer"
                              onClick={event => {
                                event.preventDefault();
                                event.stopPropagation();
                                if (scheduleId != null && scheduleName.name != null) {
                                  onOpenSchedule({ id: scheduleId, name: scheduleName.name });
                                }
                              }}
                            >
                              <Icon name="external-link" className="size-3.5" />
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <span role="status">Loading...</span>
                      )}
                    </span>
                  ) : null}
                </span>
              }
            >
              <span
                aria-label="Scheduled run"
                className="inline-flex items-center"
                onMouseEnter={resolveScheduleName}
                onFocus={resolveScheduleName}
              >
                <Icon name="calendar" className="size-3.5 text-primary-button-bg" />
              </span>
            </Tooltip>
          ) : null}
        </SessionSelectSurface>
        {onRequestDelete != null ? (
          <div
            className={cn(
              'ml-auto shrink-0 transition-opacity',
              // Visible below md; md+ hide until hover/focus/open (same pattern as ThreadListRow).
              // md: variants survive host Tailwind tree-shaking.
              'md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 md:group-has-[[aria-expanded=true]]:opacity-100',
            )}
            onClick={event => event.stopPropagation()}
            onKeyDown={event => event.stopPropagation()}
          >
            <DropdownMenu
              align="end"
              className="min-w-40"
              trigger={
                <button
                  type="button"
                  className={auiButtonClass({ variant: 'ghost', size: 'icon', className: 'size-7' })}
                  aria-label={`Actions for ${title}`}
                >
                  <Icon name="ellipsis" />
                </button>
              }
            >
              <PermissionGuard allowed={canDelete}>
                <DropdownMenuItem
                  className="whitespace-nowrap text-failure-bg focus-visible:text-failure-bg"
                  onClick={() => {
                    if (canDelete) onRequestDelete();
                  }}
                >
                  <Icon name="trash" className="size-3.5" />
                  Delete
                </DropdownMenuItem>
              </PermissionGuard>
            </DropdownMenu>
          </div>
        ) : null}
      </div>

      <SessionSelectSurface
        {...(href == null ? {} : { href })}
        onSelect={onSelect}
        className="flex w-full items-end justify-between gap-2 px-4 pt-2 pb-3 text-left text-xs text-text-secondary"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {subjectLabel != null && subjectInitials != null ? (
            <Tooltip content={subjectLabel}>
              <span aria-label={subjectLabel} className="inline-flex shrink-0">
                <Avatar size="sm" aria-hidden>
                  <AvatarFallback>{subjectInitials}</AvatarFallback>
                </Avatar>
              </span>
            </Tooltip>
          ) : null}
          {agentName != null ? (
            <>
              <Icon name="agent-2" className="size-3 shrink-0" />
              <span className="truncate">{agentName}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          <Tooltip content={absolute} side="bottom">
            <span>{relative}</span>
          </Tooltip>
        </span>
        <span className="shrink-0 tabular-nums">{formatSessionListMetrics(metrics)}</span>
      </SessionSelectSurface>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentSessionListRow: typeof AgentSessionListRow;
  }
}
