'use client';

import { keepPreviousData, useQueries } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useOptionalAgentMetricsServer } from '../../server/ServerContext.js';
import type { AgentMetricChartData, AgentMetricMeter, AgentMetricPoint } from '../../server/types.js';
import { DEFAULT_SESSION_TIME_WINDOW_MS } from '../../utils/sessionShareUrl.js';

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
/** Day count of `DEFAULT_SESSION_TIME_WINDOW_MS`, which the library meters query uses. */
export const AGENT_LIBRARY_METERS_WINDOW_DAYS = DEFAULT_SESSION_TIME_WINDOW_MS / MS_PER_DAY;
/** Daily sessions series length; matches the meters window. */
export const AGENT_LIBRARY_SPARKLINE_DAYS = AGENT_LIBRARY_METERS_WINDOW_DAYS;
const SPARKLINE_WINDOW_MS = AGENT_LIBRARY_SPARKLINE_DAYS * MS_PER_DAY;
const CHART_NAME = 'sessions_over_time';

export type AgentLibraryDailyPoint = {
  timestamp: string;
  value: number;
};

export type AgentLibraryUsageStats = {
  /** Sessions in the meters window; prefers the agent-wide figure when visible. */
  totalSessions: number | null;
  /** Spend on the sessions the viewer created. */
  createdByMeCostUsd: number | null;
  /** Spend across every user's sessions; null when the viewer may not see it. */
  totalCostUsd: number | null;
  costPerSessionUsd: number | null;
  dailyPoints: AgentLibraryDailyPoint[] | null;
};

function finite(value: number | null | undefined): number | null {
  return value == null || !Number.isFinite(value) ? null : value;
}

function meterPair(
  meters: readonly AgentMetricMeter[],
  name: string,
): { createdByMe: number | null; total: number | null } {
  const match = meters.find(meter => meter.name === name);
  if (match == null) return { createdByMe: null, total: null };
  return { createdByMe: finite(match.createdByMeAggregateValue), total: finite(match.aggregateValue) };
}

/** Prefer the agent-wide figure when the viewer can see it. */
function meterValue(meters: readonly AgentMetricMeter[], name: string): number | null {
  const { createdByMe, total } = meterPair(meters, name);
  return total ?? createdByMe;
}

function chartPoints(points: readonly AgentMetricPoint[] | undefined): AgentLibraryDailyPoint[] | null {
  if (points == null) return null;
  return points.map(point => ({
    timestamp: point.timestamp,
    value: Number.isFinite(point.value) ? point.value : 0,
  }));
}

type UsageQueries = {
  meters: { data: AgentMetricMeter[] | undefined; isError: boolean; isPending: boolean } | undefined;
  chart: { data: AgentMetricChartData | undefined; isError: boolean; isPending: boolean } | undefined;
};

/** `undefined` until every enabled request for the agent settles, so each row paints once. */
function usageFromQueries({ meters, chart }: UsageQueries): AgentLibraryUsageStats | undefined {
  if (meters?.isPending === true || chart?.isPending === true) return undefined;
  const meterRows = meters?.data;
  const cost = meterRows == null ? { createdByMe: null, total: null } : meterPair(meterRows, 'total_cost_in_usd');
  return {
    totalSessions: meterRows == null ? null : meterValue(meterRows, 'total_sessions'),
    createdByMeCostUsd: cost.createdByMe,
    totalCostUsd: cost.total,
    costPerSessionUsd: meterRows == null ? null : meterValue(meterRows, 'cost_per_session_in_usd'),
    dailyPoints: chart?.data == null ? null : chartPoints(chart.data.graphs[0]?.graphLines[0]?.values),
  };
}

function requireServer<T>(server: T | null): T {
  if (server == null) throw new Error('Usage stats require a server port.');
  return server;
}

/** Rolling windows end on a minute boundary so reopening the library within a minute reuses cached stats. */
function usageWindow(): { metersStart: string; sparklineStart: string; end: string } {
  const now = Math.floor(Date.now() / MS_PER_MINUTE) * MS_PER_MINUTE;
  return {
    metersStart: new Date(now - DEFAULT_SESSION_TIME_WINDOW_MS).toISOString(),
    sparklineStart: new Date(now - SPARKLINE_WINDOW_MS).toISOString(),
    end: new Date(now).toISOString(),
  };
}

/**
 * Loads per-agent spend meters and a 30d sessions sparkline for the
 * visible library page. Each agent paints as its own requests finish.
 * ponytail: two requests per agent (N+1). Replace with one batched metrics
 * call if the library page grows past a few dozen rows.
 */
export function useAgentLibraryUsageStats({
  agentIds,
  refreshKey,
}: {
  agentIds: readonly string[];
  refreshKey: number;
}): {
  usageByAgentId: Map<string, AgentLibraryUsageStats>;
  metricsEnabled: boolean;
} {
  const metrics = useOptionalAgentMetricsServer();
  const queryClient = useServerQueryClient();
  const metricsEnabled = metrics != null;
  const [range, setRange] = useState(usageWindow);
  const ids = useMemo(() => [...new Set(agentIds)], [agentIds]);

  const metersQueries = useQueries(
    {
      queries: ids.map(agentId => {
        const request = { agentId, startTimestamp: range.metersStart, endTimestamp: range.end };
        return {
          queryKey: queryKeys.metrics.meters(request),
          queryFn: () => requireServer(metrics).getMeters(request),
          enabled: metricsEnabled,
          placeholderData: keepPreviousData,
        };
      }),
    },
    queryClient,
  );
  const chartQueries = useQueries(
    {
      queries: ids.map(agentId => {
        const request = {
          agentId,
          startTimestamp: range.sparklineStart,
          endTimestamp: range.end,
          chartName: CHART_NAME,
        };
        return {
          queryKey: queryKeys.metrics.chartData(request),
          queryFn: () => requireServer(metrics).getChartData(request),
          enabled: metricsEnabled,
          placeholderData: keepPreviousData,
        };
      }),
    },
    queryClient,
  );

  // The library bumps refreshKey after agent changes; move the window up to now, keeping rows'
  // previous numbers until the new window loads.
  const lastRefreshKeyRef = useRef(refreshKey);
  useEffect(() => {
    if (lastRefreshKeyRef.current === refreshKey) return;
    lastRefreshKeyRef.current = refreshKey;
    setRange(usageWindow());
  }, [refreshKey]);

  const usageByAgentId = new Map<string, AgentLibraryUsageStats>();
  if (metricsEnabled) {
    ids.forEach((agentId, index) => {
      const usage = usageFromQueries({
        meters: metersQueries[index],
        chart: chartQueries[index],
      });
      if (usage != null) usageByAgentId.set(agentId, usage);
    });
  }

  return { usageByAgentId, metricsEnabled };
}
