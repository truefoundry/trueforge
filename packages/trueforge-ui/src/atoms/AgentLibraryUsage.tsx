'use client';

import { useId, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';

import { roundedPolylinePath } from './lib/roundedPolylinePath.js';
import {
  AGENT_LIBRARY_SPARKLINE_DAYS,
  type AgentLibraryDailyPoint,
  type AgentLibraryUsageStats,
} from './lib/useAgentLibraryUsageStats.js';
import { Skeleton } from './primitives/Skeleton.js';
import { Tooltip } from './primitives/Tooltip.js';

/** Softens sparkline peaks without drifting far from the sampled day values. */
const SPARKLINE_CORNER_RADIUS = 1.75;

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

function nearestSparklineIndex({
  clientX,
  svg,
  count,
  width,
}: {
  clientX: number;
  svg: SVGSVGElement;
  count: number;
  width: number;
}): number {
  if (count <= 1) return 0;
  const rect = svg.getBoundingClientRect();
  const x = ((clientX - rect.left) / Math.max(rect.width, 1)) * width;
  const step = width / (count - 1);
  return Math.max(0, Math.min(count - 1, Math.round(x / step)));
}

function AgentLibrarySparkline({
  points,
  agentName,
}: {
  points: readonly AgentLibraryDailyPoint[] | null | undefined;
  agentName: string;
}) {
  const gradientId = useId();
  const [hover, setHover] = useState<{
    index: number;
    clientX: number;
    clientY: number;
  } | null>(null);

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

  const width = 80;
  const height = 28;
  const padY = 2;
  // Session counts are never negative; anchoring at 0 keeps a quiet day from looking like a crash.
  const max = Math.max(0, ...points.map(point => point.value));
  const span = max || 1;
  const stepX = points.length === 1 ? 0 : width / (points.length - 1);
  const coords = points.map((point, index) => {
    const x = points.length === 1 ? width / 2 : index * stepX;
    const y = height - padY - (Math.max(0, point.value) / span) * (height - padY * 2);
    return { x, y };
  });
  const linePath = roundedPolylinePath({ points: coords, radius: SPARKLINE_CORNER_RADIUS });
  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaPath =
    first == null || last == null
      ? ''
      : `${linePath} L ${String(last.x)} ${String(height)} L ${String(first.x)} ${String(height)} Z`;
  const hoverPoint = hover != null ? points[hover.index] : null;
  const hoverCoord = hover != null ? coords[hover.index] : null;

  const onMouseMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    const index = nearestSparklineIndex({
      clientX: event.clientX,
      svg: event.currentTarget,
      count: points.length,
      width,
    });
    setHover({ index, clientX: event.clientX, clientY: event.clientY });
  };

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
      <svg
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        preserveAspectRatio="none"
        className="h-7 w-full cursor-crosshair overflow-visible text-indigo-500"
        aria-label={`Daily sessions over ${String(AGENT_LIBRARY_SPARKLINE_DAYS)} days for ${agentName}`}
        role="img"
        onMouseMove={onMouseMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity={0.35} />
            <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
          </linearGradient>
        </defs>
        {areaPath !== '' ? <path d={areaPath} fill={`url(#${gradientId})`} stroke="none" /> : null}
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          d={linePath}
        />
        {hoverCoord != null ? (
          <>
            <line
              x1={hoverCoord.x}
              x2={hoverCoord.x}
              y1={0}
              y2={height}
              stroke="currentColor"
              strokeOpacity={0.25}
              strokeWidth={1}
            />
            <circle cx={hoverCoord.x} cy={hoverCoord.y} r={2.5} fill="currentColor" />
          </>
        ) : null}
      </svg>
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
