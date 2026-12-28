// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentMetricsContainer } from '@/containers/AgentMetricsContainer.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type {
  AgentMetricChartData,
  AgentMetricChartDataRequest,
  AgentMetricChartDefinition,
  AgentMetricRangeRequest,
  AgentMetricsServer,
} from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { createMockAgentUIServer } from '../server/mockServer.js';

const definitions: AgentMetricChartDefinition[] = [
  {
    name: 'sessions_over_time',
    displayName: 'Sessions',
    description: 'Session starts over time',
    chartType: 'line',
  },
];

function renderMetrics(metrics: AgentMetricsServer) {
  render(
    <SlotsProvider
      overrides={{
        AgentMetricChart: ({ graph, definition, error }) => (
          <div>
            {error ?? `${definition.displayName}: ${String(graph?.graphLines[0]?.values[0]?.value ?? 'empty')}`}
          </div>
        ),
        AgentMetricsTimeRangeFilter: ({ onTimeRangeChange }) => (
          <button
            type="button"
            onClick={() =>
              onTimeRangeChange({
                startTs: Date.parse('2026-08-20T00:00:00.000Z'),
                endTs: Date.parse('2026-08-21T00:00:00.000Z'),
              })
            }
          >
            Set custom range
          </button>
        ),
      }}
    >
      <ServerProvider server={createMockAgentUIServer({ metrics })}>
        <AgentMetricsContainer agentId="agent-1" />
      </ServerProvider>
    </SlotsProvider>,
  );
}

describe('AgentMetricsContainer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-08-28T13:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads the default 24-hour range and reloads a custom range', async () => {
    const getMeters = vi.fn(async (_request: AgentMetricRangeRequest) => [
      {
        name: 'total_turns',
        aggregateValue: 30,
        createdByMeAggregateValue: 4,
        description: 'Total turns',
        unit: 'count',
      },
      {
        name: 'avg_turns_per_session',
        aggregateValue: 2.5,
        createdByMeAggregateValue: 2,
        description: 'Avg turns / session',
        unit: 'count',
      },
      {
        name: 'total_sessions',
        aggregateValue: 12,
        createdByMeAggregateValue: 2,
        description: 'Total sessions',
        unit: 'count',
      },
      {
        name: 'cost_per_session_in_usd',
        aggregateValue: 0.104,
        createdByMeAggregateValue: 0.1,
        description: 'Average cost',
        unit: '$',
      },
      {
        name: 'total_cost_in_usd',
        aggregateValue: 1.248,
        createdByMeAggregateValue: 0.2,
        description: 'Total cost',
        unit: '$',
      },
      {
        name: 'min_turns_per_session',
        aggregateValue: 1,
        createdByMeAggregateValue: 1,
        description: 'Min turns',
        unit: 'count',
      },
      {
        name: 'median_turns_per_session',
        aggregateValue: 2,
        createdByMeAggregateValue: 2,
        description: 'Median turns',
        unit: 'count',
      },
      {
        name: 'max_turns_per_session',
        aggregateValue: 5,
        createdByMeAggregateValue: 3,
        description: 'Max turns',
        unit: 'count',
      },
      {
        name: 'total_session_duration_ms',
        aggregateValue: 48_000,
        createdByMeAggregateValue: 7_900,
        description: 'Total duration',
        unit: 'ms',
      },
      {
        name: 'min_session_duration_ms',
        aggregateValue: 3_885,
        createdByMeAggregateValue: 3_900,
        description: 'Min duration',
        unit: 'ms',
      },
      {
        name: 'median_session_duration_ms',
        aggregateValue: 3_981,
        createdByMeAggregateValue: 3_950,
        description: 'Median duration',
        unit: 'ms',
      },
      {
        name: 'p95_session_duration_ms',
        aggregateValue: 4_561,
        createdByMeAggregateValue: 4_400,
        description: 'P95 duration',
        unit: 'ms',
      },
      {
        name: 'max_session_duration_ms',
        aggregateValue: 4_625,
        createdByMeAggregateValue: 4_500,
        description: 'Max duration',
        unit: 'ms',
      },
    ]);
    const getChartData = vi.fn(async (_request: AgentMetricChartDataRequest): Promise<AgentMetricChartData> => ({
      step: '3600',
      graphs: [
        {
          name: 'sessions_over_time',
          displayName: 'Sessions per hour',
          description: 'Sessions each hour',
          unit: 'count',
          chartType: 'line',
          graphLines: [
            {
              name: 'sessions',
              values: [{ timestamp: '2026-08-28T12:00:00.000Z', value: 4 }],
            },
          ],
        },
      ],
    }));
    renderMetrics({
      getCharts: vi.fn(async () => definitions),
      getMeters,
      getChartData,
    });

    expect(await screen.findAllByRole('heading', { level: 3 })).toHaveLength(6);
    expect(screen.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual([
      'Total cost',
      'Average cost',
      'Total sessions',
      'Avg turns / session',
      'Turns',
      'Session duration',
    ]);
    expect(screen.getByText('Total cost divided by total sessions.')).toBeInTheDocument();
    const turnStatistics = screen.getByRole('region', { name: 'Turns' });
    const allSessions = within(turnStatistics).getByRole('group', { name: 'All sessions' });
    expect(within(allSessions).getByText('Total turns')).toBeInTheDocument();
    expect(within(allSessions).getByText('30')).toBeInTheDocument();
    const turnsPerSession = within(turnStatistics).getByRole('group', { name: 'Turns per session' });
    expect(within(turnsPerSession).getByText('Median')).toBeInTheDocument();
    expect(within(turnsPerSession).getByText('2')).toBeInTheDocument();
    const durationStatistics = screen.getByRole('region', { name: 'Session duration' });
    const allSessionDuration = within(durationStatistics).getByRole('group', { name: 'All sessions' });
    expect(within(allSessionDuration).getByText('Total duration')).toBeInTheDocument();
    expect(within(allSessionDuration).getByText('48s')).toHaveAttribute('title', '48 seconds');
    const durationPerSession = within(durationStatistics).getByRole('group', { name: 'Duration per session' });
    expect(within(durationPerSession).getByText('Median')).toBeInTheDocument();
    expect(within(durationPerSession).getByText('4s')).toHaveAttribute('title', '4 seconds');
    expect(within(durationPerSession).queryByText('P95')).not.toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('$1.2480')).toBeInTheDocument();
    expect(await screen.findByText('Sessions: 4')).toBeInTheDocument();
    const defaultRequest = getMeters.mock.calls[0]?.[0];
    expect(defaultRequest?.agentId).toBe('agent-1');
    expect(Date.parse(defaultRequest?.endTimestamp ?? '') - Date.parse(defaultRequest?.startTimestamp ?? '')).toBe(
      24 * 60 * 60 * 1000,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set custom range' }));
    await waitFor(() => expect(getMeters).toHaveBeenCalledTimes(2));
    expect(getChartData).toHaveBeenLastCalledWith({
      agentId: 'agent-1',
      startTimestamp: '2026-08-20T00:00:00.000Z',
      endTimestamp: '2026-08-21T00:00:00.000Z',
      chartName: 'sessions_over_time',
    });
  });

  it('falls back to the caller numbers when agent-wide values are withheld', async () => {
    renderMetrics({
      getCharts: vi.fn(async () => []),
      getMeters: vi.fn(async () => [
        {
          name: 'total_cost_in_usd',
          aggregateValue: null,
          createdByMeAggregateValue: 0.5,
          description: 'Total cost',
          unit: '$',
        },
        {
          name: 'median_session_duration_ms',
          aggregateValue: null,
          createdByMeAggregateValue: 3_500,
          description: 'Median duration',
          unit: 'ms',
        },
      ]),
      getChartData: vi.fn(async () => ({ step: '3600', graphs: [] })),
    });

    expect(await screen.findByText('$0.5000')).toBeInTheDocument();
    const durationStatistics = screen.getByRole('region', { name: 'Session duration' });
    expect(within(durationStatistics).getByText('4s')).toBeInTheDocument();
  });

  it('shows long session durations in minutes and hours', async () => {
    renderMetrics({
      getCharts: vi.fn(async () => []),
      getMeters: vi.fn(async () => [
        {
          name: 'median_session_duration_ms',
          aggregateValue: 115_200,
          createdByMeAggregateValue: 0,
          description: 'Median duration',
          unit: 'ms',
        },
        {
          name: 'max_session_duration_ms',
          aggregateValue: 196_171_649,
          createdByMeAggregateValue: 0,
          description: 'Max duration',
          unit: 'ms',
        },
      ]),
      getChartData: vi.fn(async () => ({ step: '3600', graphs: [] })),
    });

    const durationStatistics = await screen.findByRole('region', { name: 'Session duration' });
    expect(within(durationStatistics).getByText('1.92m')).toHaveAttribute('title', '1 minute 55 seconds');
    expect(within(durationStatistics).getByText('54.49h')).toHaveAttribute('title', '54 hours 29 minutes 32 seconds');
  });

  it('shows empty states when the server returns no metrics', async () => {
    renderMetrics({
      getCharts: vi.fn(async () => []),
      getMeters: vi.fn(async () => []),
      getChartData: vi.fn(async () => ({ step: '3600', graphs: [] })),
    });

    expect(await screen.findByText('No aggregate metrics')).toBeInTheDocument();
    expect(screen.getByText('No charts available')).toBeInTheDocument();
  });
});
