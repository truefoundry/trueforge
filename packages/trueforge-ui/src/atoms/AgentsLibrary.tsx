'use client';

import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';

import { useResourcePermissions } from '../hooks/useResourcePermissions.js';
import { useSessionShareSearch } from '../hooks/useSessionShareSearch.js';
import { Icon } from '../icons/Icon.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { isSchedulesChromeEnabled, isSessionsChromeEnabled } from '../server/serverChrome.js';
import { useOptionalAgentSessionsServer, useOptionalScheduleServer } from '../server/ServerContext.js';
import { libraryAgentId, useShellMode } from '../server/ShellModeContext.js';
import type { AgentLibraryEntry, AgentSpec, Schedule, Subject } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { readLibraryShareSearch, replaceLibraryShareSearch } from '../utils/libraryShareUrl.js';
import { replaceScheduleShareSearch } from '../utils/scheduleShareUrl.js';
import {
  AgentLibrarySparklineCell,
  AgentSessionsCell,
  AgentSpendCell,
  agentLibraryUsageLabels,
} from './AgentLibraryUsage.js';
import { AgentOverflowMenu } from './AgentOverflowMenu.js';
import { CreatedByCell } from './CreatedByCell.js';
import { modelSelectionKey } from './draft/autoModel.js';
import { EmptyScreen, EmptyScreenQueryHighlight } from './EmptyScreen.js';
import { auiButtonClass } from './lib/buttonClasses.js';
import { cn } from './lib/cn.js';
import { isMobileNavDrawerOpen } from './lib/isMobileNavDrawerOpen.js';
import { mountName } from './lib/mountName.js';
import { useAgentLibraryUsageStats, type AgentLibraryUsageStats } from './lib/useAgentLibraryUsageStats.js';
import { useIsMobile } from './lib/useIsMobile.js';
import { useSearchAgentsList } from './lib/useSearchAgentsList.js';
import { PageHeader } from './PageHeader.js';
import { Button } from './primitives/Button.js';
import { DataTable } from './primitives/DataTable.js';
import SearchInput from './primitives/SearchInput.js';
import { ShellLink } from './primitives/ShellLink.js';
import { Skeleton } from './primitives/Skeleton.js';
import { DEFAULT_TABLE_PAGE_SIZE, TableTokenPagination } from './primitives/Table.js';
import { Tooltip } from './primitives/Tooltip.js';

/** API max page size for agents list. */
const AGENTS_PAGE_SIZE_OPTIONS = [10, 25] as const;

type AgentLibraryTableRow = AgentLibraryEntry & {
  sessionsCount: number | null | undefined;
};

/** Loading (`undefined`) sorts after known values; `null` stays comparable. */
function compareSessionsCount({ a, b }: { a: number | null | undefined; b: number | null | undefined }): number {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (a === b) return 0;
  return a > b ? 1 : -1;
}

export type AgentsLibraryProps = {
  onSelectAgent?: (agentName: string) => void;
  /** Leading chrome for the page header (e.g. mobile nav hamburger). */
  headerStart?: ReactNode;
};

export type AgentScheduleSummary = {
  count: number;
  pausedCount: number;
  activeNames: string[];
  pausedNames: string[];
};

export type AgentLibraryRowProps = {
  agent: AgentLibraryEntry;
  canMutate: boolean;
  canUseAgent?: boolean;
  canManageAgent?: boolean;
  canDeleteAgent?: boolean;
  canManageSchedules: boolean;
  scheduleSummary?: AgentScheduleSummary | null;
  usage?: AgentLibraryUsageStats;
  showMetricsColumns?: boolean;
  onOpenSchedules?: () => void;
  onCreateSchedule?: () => void;
  onOpen?: () => void;
  /** Agent id for the library detail deep link when `onOpen` is set. */
  openAgentId?: string;
  onTry: () => void;
  onEdit: () => void;
  onManageSchedules?: () => void;
};

/** Short label for model fqns like `provider/gpt-4.1` → `gpt-4.1`. */
function displayModelLabel(modelName: string): string {
  const slash = modelName.lastIndexOf('/');
  return slash >= 0 ? modelName.slice(slash + 1) : modelName;
}

/** Sectioned list tooltip for MCP / skill mounts (one name per line). */
function mountNamesTooltip({ title, names }: { title: string; names: readonly string[] }) {
  return (
    <span className="flex max-w-xs flex-col gap-1.5 text-left">
      <span className="text-[0.625rem] font-medium tracking-wide text-text-secondary uppercase">{title}</span>
      <span className="flex flex-col gap-0.5">
        {names.map(name => (
          <span key={name} className="break-all">
            {name}
          </span>
        ))}
      </span>
    </span>
  );
}

function AgentSchedulesEmptyState({
  agentName,
  onOpen,
  disabled,
  alwaysShowAdd = false,
}: {
  agentName: string;
  onOpen?: () => void;
  disabled: boolean;
  /** Touch has no hover — show the add button instead of the `-` placeholder. */
  alwaysShowAdd?: boolean;
}) {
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
        disabled={disabled}
        aria-label={`Add schedule for ${agentName}`}
        className={alwaysShowAdd ? 'inline-flex' : 'hidden md:group-hover:inline-flex'}
        onClick={onOpen}
      >
        <Icon name="plus" className="size-3.5 shrink-0" />
        Schedule
      </Button.Ghost>
    </>
  );
}

function AgentNameContent({
  name,
  description,
  createdBySubject,
  onOpen,
  openAgentId,
}: {
  name: string;
  description: string | null;
  createdBySubject?: Subject;
  onOpen?: () => void;
  openAgentId?: string;
}) {
  const nameNode =
    onOpen == null ? (
      <span className="text-text-primary block truncate font-medium">{name}</span>
    ) : openAgentId != null ? (
      <ShellLink
        place={{ type: 'libraryAgent', agentId: openAgentId }}
        className="block max-w-full cursor-pointer text-left"
        aria-label={`Open ${name}`}
        onNavigate={onOpen}
      >
        <span className="text-text-primary block truncate font-medium">{name}</span>
      </ShellLink>
    ) : (
      <button
        type="button"
        className="block max-w-full cursor-pointer text-left"
        aria-label={`Open ${name}`}
        onClick={onOpen}
      >
        <span className="text-text-primary block truncate font-medium">{name}</span>
      </button>
    );

  const titledName =
    description == null ? (
      nameNode
    ) : (
      <Tooltip
        content={description}
        className="max-w-sm whitespace-normal text-left"
        triggerClassName="block min-w-0 w-full max-w-full"
      >
        {nameNode}
      </Tooltip>
    );

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {titledName}
      {createdBySubject != null ? <CreatedByCell subject={createdBySubject} /> : null}
    </div>
  );
}

function agentDisplayDescription(agent: AgentLibraryEntry): string | null {
  const storedDescription = agent.description?.trim() || null;
  // Create falls back to name when description is missing; don't echo it under the title.
  return storedDescription != null && storedDescription !== agent.name ? storedDescription : null;
}

function AgentConfigurationSummary({
  agentName,
  modelLabel,
  modelTitle,
  skillNames,
  mcpNames,
  className,
}: {
  agentName: string;
  modelLabel: string | null;
  modelTitle: string;
  skillNames: readonly string[];
  mcpNames: readonly string[];
  className?: string;
}) {
  const skillsCount = skillNames.length;
  const mcpCount = mcpNames.length;
  const hasConfiguration = modelLabel != null || skillsCount > 0 || mcpCount > 0;
  if (!hasConfiguration) {
    return (
      <span className="text-text-secondary text-sm" aria-label={`Configuration unavailable for ${agentName}`}>
        —
      </span>
    );
  }

  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5', className)}>
      {modelLabel != null ? (
        <Tooltip content={modelTitle}>
          <span className="truncate text-sm text-text-primary" aria-label={modelTitle}>
            {modelLabel}
          </span>
        </Tooltip>
      ) : (
        <span className="text-text-secondary text-sm">—</span>
      )}
      {mcpCount === 0 && skillsCount === 0 ? (
        <span className="text-text-secondary text-xs">no tools</span>
      ) : (
        <span className="text-text-secondary inline-flex min-w-0 flex-wrap items-center gap-x-1 text-xs">
          {mcpCount > 0 ? (
            <Tooltip
              content={mountNamesTooltip({ title: 'MCP', names: mcpNames })}
              className="max-w-xs whitespace-normal"
            >
              <span className="cursor-default" aria-label={`MCP: ${mcpNames.join(', ')}`}>
                {mcpCount} MCP
              </span>
            </Tooltip>
          ) : null}
          {mcpCount > 0 && skillsCount > 0 ? <span aria-hidden>•</span> : null}
          {skillsCount > 0 ? (
            <Tooltip
              content={mountNamesTooltip({
                title: skillsCount === 1 ? 'Skill' : 'Skills',
                names: skillNames,
              })}
              className="max-w-xs whitespace-normal"
            >
              <span className="cursor-default" aria-label={`Skills: ${skillNames.join(', ')}`}>
                {skillsCount} skill{skillsCount === 1 ? '' : 's'}
              </span>
            </Tooltip>
          ) : null}
        </span>
      )}
    </div>
  );
}

function AgentConfigurationCell({ agent }: { agent: AgentLibraryEntry }) {
  const spec = agent.agentSpec;
  const modelName = spec && modelSelectionKey(spec.model);
  const skillNames = (spec?.skills ?? []).map(mountName).filter((name: string | null): name is string => name != null);
  const mcpNames = (spec?.mcpServers ?? [])
    .map(mountName)
    .filter((name: string | null): name is string => name != null);
  const modelLabel = modelName != null ? displayModelLabel(modelName) : null;
  return (
    <AgentConfigurationSummary
      agentName={agent.name}
      modelLabel={modelLabel}
      modelTitle={modelName ?? ''}
      skillNames={skillNames}
      mcpNames={mcpNames}
    />
  );
}

function AgentTryButton({
  agentName,
  canUseAgent,
  onTry,
}: {
  agentName: string;
  canUseAgent: boolean;
  onTry: () => void;
}) {
  const PermissionGuard = useSlot('PermissionGuard');
  return (
    <PermissionGuard allowed={canUseAgent}>
      <ShellLink
        place={{ type: 'agent', agentName }}
        aria-label={`Chat with agent ${agentName}`}
        className={auiButtonClass({ variant: 'secondary', size: 'large' })}
        onNavigate={onTry}
      >
        <Icon name="message-square-more" className="size-3.5" />
        Chat
      </ShellLink>
    </PermissionGuard>
  );
}

function AgentOverflow({
  agent,
  canMutate,
  canUseAgent,
  canManageAgent,
  canDeleteAgent,
  canManageSchedules,
  onEdit,
  onManageSchedules,
}: {
  agent: AgentLibraryEntry;
  canMutate: boolean;
  canUseAgent: boolean;
  canManageAgent: boolean;
  canDeleteAgent: boolean;
  canManageSchedules: boolean;
  onEdit: () => void;
  onManageSchedules?: () => void;
}) {
  const spec = agent.agentSpec;
  const storedDescription = agent.description?.trim() || null;
  return (
    <AgentOverflowMenu
      agentName={agent.name}
      {...(storedDescription != null ? { description: storedDescription } : {})}
      {...(spec != null ? { agentSpec: spec } : {})}
      canMutate={canMutate}
      canUse={canUseAgent}
      canManage={canManageAgent}
      canDelete={canDeleteAgent}
      canManageSchedules={canManageSchedules}
      onEdit={onEdit}
      {...(onManageSchedules != null ? { onManageSchedules } : {})}
    />
  );
}

function AgentSchedulesContent({
  scheduleSummary,
  agentName,
  onOpenSchedules,
  onCreateSchedule,
  canUseAgent,
  alwaysShowAdd = false,
}: {
  scheduleSummary: AgentScheduleSummary | null | undefined;
  agentName: string;
  onOpenSchedules?: () => void;
  onCreateSchedule?: () => void;
  canUseAgent: boolean;
  alwaysShowAdd?: boolean;
}) {
  if (scheduleSummary === undefined) return null;
  if (scheduleSummary != null && scheduleSummary.count > 0) {
    return (
      <AgentSchedulesBadge
        summary={scheduleSummary}
        agentName={agentName}
        onOpen={onOpenSchedules}
        disabled={!canUseAgent}
      />
    );
  }
  if (scheduleSummary != null) {
    return (
      <AgentSchedulesEmptyState
        agentName={agentName}
        onOpen={onCreateSchedule}
        disabled={!canUseAgent}
        alwaysShowAdd={alwaysShowAdd}
      />
    );
  }
  return (
    <span className="text-text-secondary text-sm" aria-label={`Schedule count unavailable for ${agentName}`}>
      —
    </span>
  );
}

function scheduleNamesTooltip(names: readonly string[]) {
  return (
    <span className="flex flex-col text-left">
      {names.map((name, index) => (
        <span key={name}>
          {name}
          {index < names.length - 1 ? ',' : ''}
        </span>
      ))}
    </span>
  );
}

function AgentSchedulesBadge({
  summary,
  agentName,
  onOpen,
  disabled,
}: {
  summary: AgentScheduleSummary;
  agentName: string;
  onOpen?: () => void;
  disabled: boolean;
}) {
  const pausedCount = summary.pausedCount;
  const activeCount = summary.count - pausedCount;
  const ariaParts = [
    ...(activeCount > 0 ? [`${activeCount} active`] : []),
    ...(pausedCount > 0 ? [`${pausedCount} paused`] : []),
  ];
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={`${ariaParts.join(', ')} schedules for ${agentName}`}
      className="inline-flex cursor-pointer items-center gap-1.5"
      onClick={onOpen}
    >
      {activeCount > 0 ? (
        <Tooltip content={scheduleNamesTooltip(summary.activeNames)} className="whitespace-normal">
          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-600/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-300">
            <Icon name="calendar-clock" className="size-3.5 shrink-0" />
            <span>{activeCount} Active</span>
          </span>
        </Tooltip>
      ) : null}
      {pausedCount > 0 ? (
        <Tooltip content={scheduleNamesTooltip(summary.pausedNames)} className="whitespace-normal">
          <span className="inline-flex items-center gap-1 rounded-md border border-amber-600/30 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-300">
            {activeCount === 0 ? <Icon name="calendar-clock" className="size-3.5 shrink-0" /> : null}
            <span>{pausedCount} Paused</span>
            <Icon name="triangle-exclamation" className="size-3.5 shrink-0" />
          </span>
        </Tooltip>
      ) : null}
    </button>
  );
}

export function AgentLibraryRow({
  agent,
  canMutate,
  canUseAgent = true,
  canManageAgent = true,
  canDeleteAgent = true,
  canManageSchedules,
  scheduleSummary,
  usage,
  showMetricsColumns = false,
  onOpenSchedules,
  onCreateSchedule,
  onOpen,
  openAgentId,
  onTry,
  onEdit,
  onManageSchedules,
}: AgentLibraryRowProps) {
  const SlottedUsageCells = useSlot('AgentLibraryUsageCells');
  const description = agentDisplayDescription(agent);
  const usageLoading = showMetricsColumns && usage == null;
  const usageCells = (
    <SlottedUsageCells
      loading={usageLoading}
      agentName={agent.name}
      showMetrics={showMetricsColumns}
      {...(usage !== undefined ? { usage } : {})}
    />
  );

  const overflowMenu = (
    <AgentOverflow
      agent={agent}
      canMutate={canMutate}
      canUseAgent={canUseAgent}
      canManageAgent={canManageAgent}
      canDeleteAgent={canDeleteAgent}
      canManageSchedules={canManageSchedules}
      onEdit={onEdit}
      {...(onManageSchedules != null ? { onManageSchedules } : {})}
    />
  );

  const tryButton = <AgentTryButton agentName={agent.name} canUseAgent={canUseAgent} onTry={onTry} />;

  const configurationSummary = <AgentConfigurationCell agent={agent} />;

  const nameContent = (
    <AgentNameContent
      name={agent.name}
      description={description}
      {...(agent.createdBySubject != null ? { createdBySubject: agent.createdBySubject } : {})}
      {...(onOpen != null ? { onOpen } : {})}
      {...(openAgentId != null ? { openAgentId } : {})}
    />
  );

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-card-bg p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">{nameContent}</div>
        {overflowMenu}
      </div>
      {configurationSummary}
      {usageCells}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <AgentSchedulesContent
            scheduleSummary={scheduleSummary}
            agentName={agent.name}
            {...(onOpenSchedules != null ? { onOpenSchedules } : {})}
            {...(onCreateSchedule != null ? { onCreateSchedule } : {})}
            canUseAgent={canUseAgent}
            alwaysShowAdd
          />
        </div>
        {tryButton}
      </div>
    </li>
  );
}

function summarizeSchedulesByAgent(schedules: readonly Schedule[]): Map<string, AgentScheduleSummary> {
  const map = new Map<string, AgentScheduleSummary>();
  for (const schedule of schedules) {
    const id = schedule.agentId;
    const prev = map.get(id) ?? { count: 0, pausedCount: 0, activeNames: [], pausedNames: [] };
    const isPaused = schedule.status === 'paused';
    const next: AgentScheduleSummary = {
      count: prev.count + 1,
      pausedCount: prev.pausedCount + (isPaused ? 1 : 0),
      activeNames: isPaused ? prev.activeNames : [...prev.activeNames, schedule.name],
      pausedNames: isPaused ? [...prev.pausedNames, schedule.name] : prev.pausedNames,
    };
    map.set(id, next);
    if (schedule.agentName != null && schedule.agentName !== '' && schedule.agentName !== id) {
      map.set(schedule.agentName, next);
    }
  }
  return map;
}

async function listAllSchedulesForAgents({
  listSchedules,
  agentIds,
}: {
  listSchedules: NonNullable<ReturnType<typeof useOptionalScheduleServer>>['listSchedules'];
  agentIds: string[];
}): Promise<Schedule[]> {
  if (agentIds.length === 0) return [];
  const rows: Schedule[] = [];
  let pageToken: string | undefined;
  do {
    const page = await listSchedules({
      agentIds,
      limit: 25,
      ...(pageToken === undefined ? {} : { pageToken }),
    });
    rows.push(...page.data);
    pageToken = page.nextPageToken;
  } while (pageToken != null && pageToken !== '');
  return rows;
}

export function AgentsLibrary({ onSelectAgent, headerStart }: AgentsLibraryProps) {
  const shell = useShellMode();
  const isMobile = useIsMobile();
  const { updateShareSearch } = useSessionShareSearch();
  const sessionsServer = useOptionalAgentSessionsServer();
  const scheduleServer = useOptionalScheduleServer();
  const SlottedAgentLibraryRow = useSlot('AgentLibraryRow');
  const track = useTrackAnalytics();
  const [query, setQuery] = useState(() => readLibraryShareSearch(window.location.search).agentName ?? '');
  const queryClient = useServerQueryClient();
  const skipNextLibraryShareSyncRef = useRef(false);
  const open = shell.libraryOpen;

  const canMutate = shell.isComposerEnabled === true;
  const agentsListEpoch = shell.agentsListEpoch;
  const showSchedulesColumn = isSchedulesChromeEnabled({ schedules: scheduleServer });
  const canOpenAgentDetails = isSessionsChromeEnabled({ sessions: sessionsServer });
  const canOpenAgentSchedules = showSchedulesColumn && canOpenAgentDetails;
  // Empty registry CTA — only when not filtering and composer can open New Agent.
  const buildNowAction =
    canMutate && query.trim() === '' ? (
      <Button.Primary type="button" onClick={() => shell.openAgentBuilder()}>
        Build Now
      </Button.Primary>
    ) : null;

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    // Re-seed when a stay-mounted library reopens; skip one sync so we don't wipe the URL.
    skipNextLibraryShareSyncRef.current = true;
    setQuery(readLibraryShareSearch(window.location.search).agentName ?? '');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (skipNextLibraryShareSyncRef.current) {
      skipNextLibraryShareSyncRef.current = false;
      return;
    }
    replaceLibraryShareSearch({
      agentName: query.trim().length === 0 ? null : query,
    });
  }, [open, query]);

  const closeLibrary = useCallback(() => {
    track(AnalyticsEvents.Library.CLOSED);
    shell.setLibraryOpen(false);
    setQuery('');
  }, [shell, track]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Let the mobile nav drawer consume Escape when it is open on top.
      if (isMobileNavDrawerOpen()) return;
      event.stopImmediatePropagation();
      closeLibrary();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [closeLibrary, open]);

  const { agents, isInitialLoading, isSearching, error, pageSize, setPageSize, canPrev, canNext, goPrev, goNext } =
    useSearchAgentsList({
      enabled: open,
      query,
      mode: 'paged',
      limit: DEFAULT_TABLE_PAGE_SIZE,
    });
  const hasPageNav = canPrev || canNext;
  const permissionAgentIds = open ? agents.map(libraryAgentId) : [];
  const { allows } = useResourcePermissions({
    resourceType: 'agent',
    resourceIds: permissionAgentIds,
  });

  const { usageByAgentId, metricsEnabled: showMetricsColumns } = useAgentLibraryUsageStats({
    agentIds: permissionAgentIds,
    refreshKey: agentsListEpoch,
  });

  const scheduleAgentIds = agents.map(libraryAgentId);
  const scheduleSummaryQuery = useQuery(
    {
      queryKey: queryKeys.schedules.forAgents(scheduleAgentIds),
      queryFn: () =>
        scheduleServer == null
          ? Promise.reject(new Error('Schedules server is not configured.'))
          : listAllSchedulesForAgents({ listSchedules: scheduleServer.listSchedules, agentIds: scheduleAgentIds }),
      enabled: open && scheduleServer != null && scheduleAgentIds.length > 0,
      select: summarizeSchedulesByAgent,
    },
    queryClient,
  );
  const scheduleByAgent = open && scheduleAgentIds.length > 0 ? (scheduleSummaryQuery.data ?? null) : null;

  // Agent saves/deletes can add or drop schedules, so refresh the summary with the agents list.
  const seenAgentsListEpochRef = useRef(agentsListEpoch);
  useEffect(() => {
    if (seenAgentsListEpochRef.current === agentsListEpoch) return;
    seenAgentsListEpochRef.current = agentsListEpoch;
    void queryClient.invalidateQueries({ queryKey: queryKeys.schedules.all() });
  }, [agentsListEpoch, queryClient]);

  const openSchedulesForAgent = ({ agentId, isNew }: { agentId: string; isNew?: boolean }) => {
    track(AnalyticsEvents.Library.AGENT_SCHEDULES_OPENED, { agent_id: agentId });
    replaceScheduleShareSearch({
      agent: null,
      status: null,
      q: null,
      isNew: isNew === true ? true : null,
      scheduleId: null,
    });
    updateShareSearch({
      agentId,
      tab: 'schedules',
      sessionId: null,
      view: null,
      timeRange: null,
      createdByMe: null,
    });
    shell.openLibraryAgent(agentId);
  };

  const handleTry = (agent: AgentLibraryEntry) => {
    track(AnalyticsEvents.Library.AGENT_TRIED, { agent_id: libraryAgentId(agent), agent_name: agent.name });
    onSelectAgent?.(agent.name);
    shell.selectLibraryAgent({
      isMutable: false,
      agentId: libraryAgentId(agent),
      agentName: agent.name,
    });
  };

  const handleEdit = (agent: AgentLibraryEntry, agentSpec: AgentSpec) => {
    track(AnalyticsEvents.Library.AGENT_EDITED, { agent_id: libraryAgentId(agent), agent_name: agent.name });
    onSelectAgent?.(agent.name);
    shell.selectLibraryAgent({
      isMutable: true,
      isCreateAgent: true,
      agentId: libraryAgentId(agent),
      agentName: agent.name,
      ...(agent.description === undefined ? {} : { description: agent.description }),
      agentSpec,
    });
  };

  const scheduleSummaryFor = (agent: AgentLibraryEntry): AgentScheduleSummary | null | undefined => {
    const id = libraryAgentId(agent);
    return showSchedulesColumn
      ? (scheduleByAgent?.get(id) ??
          scheduleByAgent?.get(agent.name) ??
          (scheduleByAgent == null ? null : { count: 0, pausedCount: 0, activeNames: [], pausedNames: [] }))
      : undefined;
  };

  const openAgentDetails = (agent: AgentLibraryEntry) => {
    const agentId = agent.agentId;
    if (agentId == null) return;
    track(AnalyticsEvents.Library.AGENT_DETAILS_OPENED, {
      agent_id: agentId,
      agent_name: agent.name,
    });
    updateShareSearch({
      agentId,
      tab: 'overview',
      sessionId: null,
      view: null,
      timeRange: null,
      createdByMe: null,
    });
    shell.openLibraryAgent(agentId);
  };

  // Own the Sessions value on each row so TanStack rebuilds sort caches when meters load.
  const tableData = useMemo(
    (): AgentLibraryTableRow[] =>
      agents.map(agent => ({
        ...agent,
        sessionsCount: usageByAgentId.get(libraryAgentId(agent))?.totalSessions,
      })),
    [agents, usageByAgentId],
  );

  if (!open) return null;

  const columns: ColumnDef<AgentLibraryTableRow>[] = [
    {
      accessorKey: 'name',
      header: 'Agent',
      sortingFn: 'alphanumeric',
      sortDescFirst: false,
      meta: {
        headerClassName: 'w-[11.7rem] min-w-[11.7rem]',
        // Fixed width so truncate works; 11.7rem = 65% of prior w-72.
        cellClassName: 'w-[11.7rem] max-w-[11.7rem]',
      },
      cell: ({ row }) => {
        const agent = row.original;
        const agentId = agent.agentId;
        return (
          <AgentNameContent
            name={agent.name}
            description={agentDisplayDescription(agent)}
            {...(agent.createdBySubject != null ? { createdBySubject: agent.createdBySubject } : {})}
            {...(canOpenAgentDetails && agentId != null
              ? { onOpen: () => openAgentDetails(agent), openAgentId: agentId }
              : {})}
          />
        );
      },
    },
    {
      id: 'configuration',
      header: 'Configuration',
      enableSorting: false,
      cell: ({ row }) => <AgentConfigurationCell agent={row.original} />,
    },
    ...(showSchedulesColumn
      ? [
          {
            id: 'schedules',
            header: 'Schedules',
            enableSorting: false,
            meta: {
              headerClassName: 'w-[9.1rem] max-w-[9.1rem]',
              cellClassName: 'w-[9.1rem] max-w-[9.1rem]',
            },
            cell: ({ row }: { row: { original: AgentLibraryTableRow } }) => {
              const agent = row.original;
              const agentId = agent.agentId;
              return (
                <AgentSchedulesContent
                  scheduleSummary={scheduleSummaryFor(agent)}
                  agentName={agent.name}
                  {...(canOpenAgentSchedules && agentId != null
                    ? {
                        onOpenSchedules: () => openSchedulesForAgent({ agentId }),
                        onCreateSchedule: () => openSchedulesForAgent({ agentId, isNew: true }),
                      }
                    : {})}
                  canUseAgent={allows(libraryAgentId(agent), 'USE')}
                />
              );
            },
          } satisfies ColumnDef<AgentLibraryTableRow>,
        ]
      : []),
    ...(showMetricsColumns
      ? [
          {
            accessorKey: 'sessionsCount',
            header: agentLibraryUsageLabels.sessions,
            sortingFn: (rowA, rowB) =>
              compareSessionsCount({
                a: rowA.original.sessionsCount,
                b: rowB.original.sessionsCount,
              }),
            sortDescFirst: false,
            cell: ({ row }: { row: { original: AgentLibraryTableRow } }) => {
              const agent = row.original;
              const usage = usageByAgentId.get(libraryAgentId(agent));
              return <AgentSessionsCell usage={usage} loading={usage == null} agentName={agent.name} />;
            },
          } satisfies ColumnDef<AgentLibraryTableRow>,
          {
            id: 'spend',
            header: agentLibraryUsageLabels.spend,
            enableSorting: false,
            cell: ({ row }: { row: { original: AgentLibraryTableRow } }) => {
              const agent = row.original;
              const usage = usageByAgentId.get(libraryAgentId(agent));
              return <AgentSpendCell usage={usage} loading={usage == null} agentName={agent.name} />;
            },
          } satisfies ColumnDef<AgentLibraryTableRow>,
          {
            id: 'daily',
            header: agentLibraryUsageLabels.daily,
            enableSorting: false,
            meta: { headerClassName: 'w-28', cellClassName: 'w-28' },
            cell: ({ row }: { row: { original: AgentLibraryTableRow } }) => {
              const agent = row.original;
              const usage = usageByAgentId.get(libraryAgentId(agent));
              return (
                <AgentLibrarySparklineCell points={usage?.dailyPoints} loading={usage == null} agentName={agent.name} />
              );
            },
          } satisfies ColumnDef<AgentLibraryTableRow>,
        ]
      : []),
    {
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      enableSorting: false,
      meta: { headerClassName: 'w-px', cellClassName: 'w-px' },
      cell: ({ row }) => {
        const agent = row.original;
        const agentSpec = agent.agentSpec;
        const agentId = agent.agentId;
        const id = libraryAgentId(agent);
        return (
          <div className="flex items-center justify-end gap-1">
            <AgentTryButton
              agentName={agent.name}
              canUseAgent={allows(id, 'USE')}
              onTry={() => {
                if (allows(id, 'USE')) handleTry(agent);
              }}
            />
            <AgentOverflow
              agent={agent}
              canMutate={canMutate}
              canUseAgent={allows(id, 'USE')}
              canManageAgent={allows(id, 'MANAGE')}
              canDeleteAgent={allows(id, 'DELETE')}
              canManageSchedules={canOpenAgentSchedules}
              onEdit={() => {
                if (agentSpec != null && allows(id, 'MANAGE')) handleEdit(agent, agentSpec);
              }}
              {...(canOpenAgentSchedules && agentId != null
                ? { onManageSchedules: () => openSchedulesForAgent({ agentId }) }
                : {})}
            />
          </div>
        );
      },
    },
  ];

  const renderAgentCard = (agent: AgentLibraryEntry) => {
    const agentSpec = agent.agentSpec;
    const agentId = agent.agentId;
    const id = libraryAgentId(agent);
    const summary = scheduleSummaryFor(agent);
    const usage = usageByAgentId.get(id);
    return (
      <SlottedAgentLibraryRow
        key={id}
        agent={agent}
        canMutate={canMutate}
        canUseAgent={allows(id, 'USE')}
        canManageAgent={allows(id, 'MANAGE')}
        canDeleteAgent={allows(id, 'DELETE')}
        canManageSchedules={canOpenAgentSchedules}
        showMetricsColumns={showMetricsColumns}
        {...(usage !== undefined ? { usage } : {})}
        {...(summary !== undefined ? { scheduleSummary: summary } : {})}
        {...(canOpenAgentSchedules && agentId != null
          ? {
              onOpenSchedules: () => openSchedulesForAgent({ agentId }),
              onCreateSchedule: () => openSchedulesForAgent({ agentId, isNew: true }),
              onManageSchedules: () => openSchedulesForAgent({ agentId }),
            }
          : {})}
        {...(canOpenAgentDetails && agentId != null
          ? {
              openAgentId: agentId,
              onOpen: () => openAgentDetails(agent),
            }
          : {})}
        onTry={() => {
          if (allows(id, 'USE')) handleTry(agent);
        }}
        onEdit={() => {
          if (agentSpec != null && allows(id, 'MANAGE')) handleEdit(agent, agentSpec);
        }}
      />
    );
  };

  const pagination = (
    <TableTokenPagination
      pageSize={pageSize}
      rowCount={agents.length}
      canPrev={canPrev}
      canNext={canNext}
      onPrev={goPrev}
      onNext={goNext}
      pageSizeOptions={AGENTS_PAGE_SIZE_OPTIONS}
      onPageSizeChange={setPageSize}
    />
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-card-bg">
      <PageHeader
        title="Agents Registry"
        start={headerStart}
        end={
          <div className="w-56 shrink-0">
            <SearchInput query={query} setQuery={setQuery} placeholder="Search agents" />
            {isSearching ? (
              <p className="sr-only" role="status">
                Searching…
              </p>
            ) : null}
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col">
        <div className={cn('min-h-0 flex-1 overflow-auto', error ? 'flex flex-col' : undefined)} aria-label="Agents">
          {isInitialLoading ? (
            <div
              className={cn('flex flex-col gap-2 py-1', isMobile && 'px-4')}
              role="status"
              aria-label="Loading agents"
            >
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className={cn('w-full rounded-md', isMobile ? 'h-32' : 'h-14')} />
              ))}
            </div>
          ) : error ? (
            <div role="alert" className="flex flex-1 flex-col items-center justify-center">
              <EmptyScreen title="Couldn't load agents" description={error} className="h-auto min-h-0 flex-none py-0" />
            </div>
          ) : agents.length === 0 ? (
            <EmptyScreen
              title="No Agents Found"
              description={
                query.trim() ? (
                  <>
                    No search results found for <EmptyScreenQueryHighlight>{query.trim()}</EmptyScreenQueryHighlight>
                  </>
                ) : (
                  'Build one in a chat, then save it as an agent.'
                )
              }
              className="flex-1"
              {...(buildNowAction != null ? { action: buildNowAction } : {})}
            />
          ) : isMobile ? (
            <ul aria-label="Agents" className="flex flex-col gap-3 px-4 py-4">
              {agents.map(agent => renderAgentCard(agent))}
            </ul>
          ) : (
            <DataTable
              columns={columns}
              data={tableData}
              getRowId={agent => libraryAgentId(agent)}
              rowClassName={agent => {
                const summary = scheduleSummaryFor(agent);
                return summary != null && summary.count === 0 ? 'group' : undefined;
              }}
              className="bg-card-bg"
            />
          )}
        </div>
        {!isInitialLoading && !error && (agents.length > 0 || hasPageNav) ? (
          <div className="shrink-0 border-t border-border">{pagination}</div>
        ) : null}
      </div>
    </div>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentsLibrary: typeof AgentsLibrary;
    AgentLibraryRow: typeof AgentLibraryRow;
  }
}
