'use client';

import type { ComponentType } from 'react';

import type { AgentMetricMeter } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { visibleMeterValue } from '../../utils/agentMetricValues.js';
import { formatDurationMs } from '../../utils/sessionDisplayFormat.js';
import { cn } from '../lib/cn.js';
import { Skeleton } from '../primitives/Skeleton.js';
import type { AgentMetricChartProps, AgentMetricStatisticsProps, AgentMetricsViewProps } from './types.js';

const featuredMetricNames = ['total_cost_in_usd', 'cost_per_session_in_usd', 'total_sessions', 'avg_turns_per_session'];
const statisticMetricNames = new Set([
  'total_turns',
  'min_turns_per_session',
  'median_turns_per_session',
  'max_turns_per_session',
  'total_session_duration_ms',
  'min_session_duration_ms',
  'median_session_duration_ms',
  'p95_session_duration_ms',
  'max_session_duration_ms',
]);
const statisticNumberFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

type StatisticItem = {
  label: string;
  meter: AgentMetricMeter | undefined;
  hint?: string;
  highlighted?: boolean;
};

type StatisticSection = {
  title: string;
  description: string;
  isDuration: boolean;
  headlineScope: string;
  headline: StatisticItem;
  distributionScope: string;
  distribution: StatisticItem[];
};

function formatExactDurationTooltip(durationMs: number): string {
  const safeMs = Math.max(0, durationMs);
  if (safeMs > 0 && Math.round(safeMs) < 1_000) {
    const ms = Math.max(1, Math.round(safeMs));
    return `${ms} ${ms === 1 ? 'millisecond' : 'milliseconds'}`;
  }
  const totalSeconds = Math.round(safeMs / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (minutes > 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  if (seconds > 0 || parts.length === 0) {
    parts.push(`${seconds} ${seconds === 1 ? 'second' : 'seconds'}`);
  }
  return parts.join(' ');
}

function formatStatisticDuration(durationMs: number): string {
  const safeMs = Math.max(0, durationMs);
  if (safeMs > 0 && Math.round(safeMs) < 1_000) {
    return `${Math.max(1, Math.round(safeMs))}ms`;
  }
  const totalSeconds = Math.round(safeMs / 1_000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  return formatDurationMs(totalSeconds * 1_000);
}

function formatStatisticValue({ meter, isDuration }: { meter: AgentMetricMeter | undefined; isDuration: boolean }): {
  value: string;
  title: string;
} {
  if (meter == null) return { value: '—', title: '—' };
  const raw = visibleMeterValue(meter);
  if (!isDuration) {
    const value = statisticNumberFormatter.format(raw);
    return { value, title: value };
  }
  return { value: formatStatisticDuration(raw), title: formatExactDurationTooltip(raw) };
}

function buildStatisticSections(meters: AgentMetricMeter[]): StatisticSection[] {
  const metersByName = new Map(meters.map(meter => [meter.name, meter]));
  const sections: StatisticSection[] = [
    {
      title: 'Turns',
      description: 'Total turns across all sessions, and the number of turns within each session.',
      isDuration: false,
      headlineScope: 'All sessions',
      headline: { label: 'Total turns', meter: metersByName.get('total_turns') },
      distributionScope: 'Turns per session',
      distribution: [
        { label: 'Min', meter: metersByName.get('min_turns_per_session') },
        { label: 'Median', meter: metersByName.get('median_turns_per_session'), highlighted: true },
        { label: 'Max', meter: metersByName.get('max_turns_per_session') },
      ],
    },
    {
      title: 'Session duration',
      description:
        'Total active time across all sessions, and active duration per session (excluding pauses and idle time).',
      isDuration: true,
      headlineScope: 'All sessions',
      headline: {
        label: 'Total duration',
        meter: metersByName.get('total_session_duration_ms'),
      },
      distributionScope: 'Duration per session',
      distribution: [
        { label: 'Min', meter: metersByName.get('min_session_duration_ms') },
        {
          label: 'Median',
          meter: metersByName.get('median_session_duration_ms'),
          hint: 'Half of sessions ran for less than this, and half for more.',
          highlighted: true,
        },
        { label: 'Max', meter: metersByName.get('max_session_duration_ms') },
      ],
    },
  ];
  return sections.filter(section => [section.headline, ...section.distribution].some(item => item.meter != null));
}

const statisticScopeClassName = 'mb-2 text-xs font-medium uppercase tracking-wider text-text-secondary';

export function AgentMetricStatistics({ meters }: AgentMetricStatisticsProps) {
  const sections = buildStatisticSections(meters);

  return (
    <div className="grid gap-4 lg:grid-cols-2" data-slot="agent-metric-statistics">
      {sections.map(section => {
        const headline = formatStatisticValue({ meter: section.headline.meter, isDuration: section.isDuration });
        return (
          <section
            key={section.title}
            aria-label={section.title}
            className="flex min-w-0 flex-col rounded-xl border border-border bg-card-bg p-4 shadow-sm"
          >
            <h3 className="text-sm font-semibold text-text-primary">{section.title}</h3>
            <p className="mt-1 text-xs text-text-secondary">{section.description}</p>
            <div className="mt-auto flex flex-col gap-4 pt-4 sm:flex-row sm:gap-0">
              <div
                role="group"
                aria-label={section.headlineScope}
                className="min-w-0 sm:w-2/5 sm:border-r sm:border-border sm:pr-4"
              >
                <p className={statisticScopeClassName}>{section.headlineScope}</p>
                <dl>
                  <dt className="truncate text-sm font-medium text-text-secondary" title={section.headline.hint}>
                    {section.headline.label}
                  </dt>
                  <dd
                    className={cn(
                      'truncate text-3xl font-bold tabular-nums',
                      section.headline.highlighted ? 'text-primary-button-bg' : 'text-text-primary',
                    )}
                    title={headline.title}
                  >
                    {headline.value}
                  </dd>
                </dl>
              </div>
              <div role="group" aria-label={section.distributionScope} className="min-w-0 flex-1 sm:pl-4">
                <p className={statisticScopeClassName}>{section.distributionScope}</p>
                <dl className="grid grid-cols-3 divide-x divide-border">
                  {section.distribution.map(item => {
                    const { value, title } = formatStatisticValue({
                      meter: item.meter,
                      isDuration: section.isDuration,
                    });
                    return (
                      <div key={item.label} className="min-w-0 px-3 text-center first:pl-0 last:pr-0">
                        <dt className="truncate text-sm font-medium text-text-secondary" title={item.hint}>
                          {item.label}
                        </dt>
                        <dd
                          className={cn(
                            'mt-1.5 truncate text-base font-bold tabular-nums',
                            item.highlighted ? 'text-primary-button-bg' : 'text-text-primary',
                          )}
                          title={title}
                        >
                          {value}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function AgentMetricsView({
  meters,
  meterError,
  charts,
  chartsLoading,
  chartsError,
  timeRange,
  onTimeRangeChange,
  showTimeRangeFilter = true,
}: AgentMetricsViewProps) {
  const AgentMetricCard = useSlot('AgentMetricCard');
  const AgentMetricChart = useSlot('AgentMetricChart');
  const AgentMetricStatistics = useSlot('AgentMetricStatistics');
  const AgentMetricsTimeRangeFilter = useSlot('AgentMetricsTimeRangeFilter');
  const featuredMeters =
    meters == null
      ? undefined
      : featuredMetricNames.flatMap(name => {
          const meter = meters.find(candidate => candidate.name === name);
          return meter == null ? [] : [meter];
        });
  const hasStatistics = meters?.some(meter => statisticMetricNames.has(meter.name)) ?? false;

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-secondary-bg/40 p-4" data-slot="agent-metrics-view">
      {showTimeRangeFilter ? (
        <div className="mb-4 flex justify-end">
          <AgentMetricsTimeRangeFilter timeRange={timeRange} onTimeRangeChange={onTimeRangeChange} />
        </div>
      ) : null}

      {meterError != null ? (
        <div className="mb-4 rounded-lg border border-failure-bg/30 bg-failure-bg/10 p-3 text-sm text-failure-bg">
          {meterError}
        </div>
      ) : meters == null ? (
        <div className="mb-4 grid gap-4" aria-label="Loading metrics">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-20 rounded-lg" />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {Array.from({ length: 2 }, (_, index) => (
              <Skeleton key={index} className="h-44 rounded-lg" />
            ))}
          </div>
        </div>
      ) : featuredMeters?.length === 0 && !hasStatistics ? (
        <div className="mb-4 rounded-lg border border-border bg-card-bg p-6 text-center text-sm text-text-secondary">
          No aggregate metrics
        </div>
      ) : (
        <div className="mb-3 grid gap-3">
          {featuredMeters != null && featuredMeters.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {featuredMeters.map(meter => (
                <AgentMetricCard key={meter.name} meter={meter} />
              ))}
            </div>
          ) : null}
          {hasStatistics ? <AgentMetricStatistics meters={meters} /> : null}
        </div>
      )}

      {chartsError != null ? (
        <div className="rounded-lg border border-failure-bg/30 bg-failure-bg/10 p-3 text-sm text-failure-bg">
          {chartsError}
        </div>
      ) : chartsLoading && charts.length === 0 ? (
        <div className="grid gap-4 lg:grid-cols-2" aria-label="Loading metric charts">
          {Array.from({ length: 2 }, (_, index) => (
            <Skeleton key={index} className="h-80 rounded-lg" />
          ))}
        </div>
      ) : charts.length === 0 ? (
        <div className="rounded-lg border border-border bg-card-bg p-6 text-center text-sm text-text-secondary">
          No charts available
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {charts
            .flatMap<AgentMetricChartProps>(chart =>
              chart.graphs != null && chart.graphs.length > 0
                ? chart.graphs.map(graph => ({ definition: chart.definition, graph, error: chart.error }))
                : [{ definition: chart.definition, error: chart.error }],
            )
            .map(({ definition, graph, error }, colorIndex) => (
              <AgentMetricChart
                key={graph == null ? definition.name : `${definition.name}:${graph.name}`}
                definition={definition}
                error={error}
                colorIndex={colorIndex}
                {...(graph == null ? {} : { graph })}
              />
            ))}
        </div>
      )}
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentMetricStatistics: ComponentType<AgentMetricStatisticsProps>;
    AgentMetricsView: ComponentType<AgentMetricsViewProps>;
  }
}
