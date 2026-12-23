'use client';

import type { ActiveElement, ChartEvent } from 'chart.js';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Line } from 'react-chartjs-2';

import {
  agentLibrarySparklineData,
  agentLibrarySparklineOptions,
  sparklinePointerClient,
} from './lib/agentLibrarySparklineChart.js';
import {
  AGENT_LIBRARY_SPARKLINE_DAYS,
  type AgentLibraryDailyPoint,
  type AgentLibraryUsageStats,
} from './lib/useAgentLibraryUsageStats.js';
import { Skeleton } from './primitives/Skeleton.js';
import { Tooltip } from './primitives/Tooltip.js';

const EMPTY_SPARKLINE_POINTS: readonly AgentLibraryDailyPoint[] = [];

/** Listing spend (e.g. $151.85). */
function formatLibraryCostUsd(costInUsd: number): string {
  return `$${costInUsd.toFixed(2)}`;
}

/** Backend day buckets are UTC midnight; local calendar would name the previous day west of UTC. */
const sparklineDayFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function formatSparklineDay(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return sparklineDayFormatter.format(new Date(ms));
}

export const agentLibraryUsageLabels = {
  spend: 'Total Spend',
  sessionsSparkline: `Sessions, ${String(AGENT_LIBRARY_SPARKLINE_DAYS)}d`,
} as const;

/** Stands in for a value the server withheld or could not produce. */
const UNAVAILABLE_VALUE = '—';

function formatSpendOrUnavailable(value: number | null | undefined): string {
  return value == null ? UNAVAILABLE_VALUE : formatLibraryCostUsd(value);
}

function SpendTooltipBody({ usage }: { usage: AgentLibraryUsageStats }) {
  const hasTotal = usage.totalCostUsd != null;
  return (
    <span className="flex max-w-xs flex-col gap-1.5 text-left">
      <span className="flex flex-col gap-0.5">
        <span>
          Your spend <span className="font-medium">{formatSpendOrUnavailable(usage.createdByMeCostUsd)}</span>
        </span>
        <span>
          Total spend <span className="font-medium">{formatSpendOrUnavailable(usage.totalCostUsd)}</span>
        </span>
        {usage.costPerSessionUsd != null ? (
          <span>
            Cost per session <span className="font-medium">{formatLibraryCostUsd(usage.costPerSessionUsd)}</span>
          </span>
        ) : null}
      </span>
      {/* Breakdown already labels your vs total spend; only explain when total is withheld. */}
      {!hasTotal ? (
        <span className="text-text-secondary text-xs whitespace-normal">
          The agent-wide total is only visible to people who manage this agent.
        </span>
      ) : null}
    </span>
  );
}

function AgentLibrarySparkline({
  points,
  agentName,
}: {
  points: readonly AgentLibraryDailyPoint[] | null | undefined;
  agentName: string;
}) {
  const series = points ?? EMPTY_SPARKLINE_POINTS;
  const [hover, setHover] = useState<{
    index: number;
    clientX: number;
    clientY: number;
  } | null>(null);

  const handleSparklineHover = useCallback((event: ChartEvent, activeElements: ActiveElement[]) => {
    const pointer = sparklinePointerClient(event.native);
    const index = activeElements[0]?.index;
    // Chart.js can fire hover without a pointer event or an indexed day.
    if (pointer == null || index == null) {
      setHover(null);
      return;
    }
    setHover({ index, clientX: pointer.clientX, clientY: pointer.clientY });
  }, []);

  const handleSparklineLeave = useCallback(() => {
    setHover(null);
  }, []);

  const chartData = useMemo(() => agentLibrarySparklineData({ points: series }), [series]);
  const maxValue = useMemo(() => Math.max(0, ...series.map(point => point.value)), [series]);
  const chartOptions = useMemo(
    () => agentLibrarySparklineOptions({ maxYValue: maxValue, onHover: handleSparklineHover }),
    [handleSparklineHover, maxValue],
  );

  if (points == null) {
    return (
      <span className="text-text-secondary text-sm" aria-label={`Activity unavailable for ${agentName}`}>
        —
      </span>
    );
  }
  if (points.length === 0 || points.every(point => point.value === 0)) {
    return (
      <span
        className="text-sm font-normal text-text-secondary/70"
        aria-label={`No sessions in the last ${String(AGENT_LIBRARY_SPARKLINE_DAYS)} days for ${agentName}`}
      >
        No data
      </span>
    );
  }

  const hoverPoint = hover != null ? points[hover.index] : null;

  return (
    <Tooltip
      open={hover != null && hoverPoint != null}
      anchor={hover != null ? { left: hover.clientX, top: hover.clientY } : null}
      interactive={false}
      triggerClassName="min-w-0 flex-1"
      content={
        hoverPoint == null ? null : (
          <span className="flex flex-col gap-0.5 text-left">
            <span className="text-text-secondary">{formatSparklineDay(hoverPoint.timestamp)}</span>
            <span className="font-medium">
              {hoverPoint.value === 1 ? '1 session' : `${String(hoverPoint.value)} sessions`}
            </span>
          </span>
        )
      }
    >
      <div
        className="h-7 w-full min-w-0 cursor-crosshair"
        onMouseLeave={handleSparklineLeave}
        onTouchEnd={handleSparklineLeave}
        onTouchCancel={handleSparklineLeave}
      >
        <Line
          data={chartData}
          options={chartOptions}
          role="img"
          aria-label={`Daily sessions over ${String(AGENT_LIBRARY_SPARKLINE_DAYS)} days for ${agentName}`}
        />
      </div>
    </Tooltip>
  );
}

function AgentSessionsCount({
  totalSessions,
  agentName,
}: {
  totalSessions: number | null | undefined;
  agentName: string;
}) {
  if (totalSessions == null) {
    return (
      <span
        className="shrink-0 text-sm text-text-secondary tabular-nums"
        aria-label={`Session count unavailable for ${agentName}`}
      >
        —
      </span>
    );
  }
  return (
    <span
      className="shrink-0 text-sm leading-none text-text-primary tabular-nums"
      aria-label={`${String(totalSessions)} sessions`}
    >
      {totalSessions}
    </span>
  );
}

function hasSparklineActivity(points: readonly AgentLibraryDailyPoint[] | null | undefined): boolean {
  return points != null && points.length > 0 && points.some(point => point.value !== 0);
}

export function AgentLibrarySparklineCell({
  points,
  loading,
  agentName,
  totalSessions,
}: {
  points: readonly AgentLibraryDailyPoint[] | null | undefined;
  loading: boolean;
  agentName: string;
  totalSessions?: number | null;
}) {
  if (loading) return <Skeleton className="h-7 w-28 rounded" />;
  // Empty window: only the muted "No data" label — no count beside it.
  if (!hasSparklineActivity(points)) {
    return <AgentLibrarySparkline points={points} agentName={agentName} />;
  }
  return (
    <div className="flex min-w-0 items-end gap-2">
      <AgentLibrarySparkline points={points} agentName={agentName} />
      <AgentSessionsCount totalSessions={totalSessions} agentName={agentName} />
    </div>
  );
}

export function AgentSpendCell({
  usage,
  loading,
  agentName,
}: {
  usage: AgentLibraryUsageStats | undefined;
  loading: boolean;
  agentName: string;
}) {
  if (loading) return <Skeleton className="h-4 w-14 rounded" />;
  const hasAnySpend =
    usage?.createdByMeCostUsd != null || usage?.totalCostUsd != null || usage?.costPerSessionUsd != null;
  if (usage == null || !hasAnySpend) {
    return (
      <span className="text-text-secondary text-sm" aria-label={`Spend unavailable for ${agentName}`}>
        {UNAVAILABLE_VALUE}
      </span>
    );
  }
  const hasTotal = usage.totalCostUsd != null;
  const totalLabel = formatSpendOrUnavailable(usage.totalCostUsd);
  return (
    <Tooltip
      content={<SpendTooltipBody usage={usage} />}
      side="bottom"
      className="max-w-xs whitespace-normal text-left"
    >
      <span
        className={hasTotal ? 'text-text-primary text-sm' : 'text-text-secondary text-sm'}
        aria-label={hasTotal ? `Total spend ${totalLabel}` : `Total spend unavailable for ${agentName}`}
      >
        {totalLabel}
      </span>
    </Tooltip>
  );
}

function UsageField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-text-secondary text-xs uppercase tracking-wide">{label}</span>
      {children}
    </div>
  );
}

export type AgentLibraryUsageCellsProps = {
  usage?: AgentLibraryUsageStats;
  loading: boolean;
  agentName: string;
  showMetrics: boolean;
};

/** Mobile card usage block. Desktop rows place the same cells in table columns. */
export function AgentLibraryUsageCells({ usage, loading, agentName, showMetrics }: AgentLibraryUsageCellsProps) {
  if (!showMetrics) return null;
  return (
    <div className="grid grid-cols-2 gap-3 text-sm">
      <UsageField label={agentLibraryUsageLabels.spend}>
        <AgentSpendCell usage={usage} loading={loading} agentName={agentName} />
      </UsageField>
      <UsageField label={agentLibraryUsageLabels.sessionsSparkline}>
        <AgentLibrarySparklineCell
          points={usage?.dailyPoints}
          loading={loading}
          agentName={agentName}
          totalSessions={usage?.totalSessions}
        />
      </UsageField>
    </div>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentLibraryUsageCells: typeof AgentLibraryUsageCells;
  }
}
