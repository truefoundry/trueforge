// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SchedulesPage } from '@/atoms/schedules/SchedulesPage.js';
import { ToasterProvider } from '@/containers/ToasterContainer.js';
import { resolveRoutesConfig } from '@/routing/paths.js';
import { ResolvedRoutesProvider } from '@/routing/ResolvedRoutesContext.js';
import { useServerQueryClient } from '@/server/queryClient.js';
import { queryKeys } from '@/server/queryKeys.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider } from '@/server/ShellModeContext.js';
import type {
  AgentUIServer,
  ListPermissionsResponse,
  PermissionsServer,
  Schedule,
  ScheduleRun,
  ScheduleServer,
} from '@/server/types.js';
import { createMockAgentSessionsServer, createMockAgentUIServer } from '../../server/mockServer.js';

const sampleSchedules: Schedule[] = [
  {
    id: 's1',
    name: 'daily-digest',
    agentId: 'demo-agent',
    agentName: 'demo-agent',
    task: 'summarize',
    cron: '0 9 * * *',
    timezone: 'UTC',
    status: 'active',
    lastRunAt: null,
  },
];

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

beforeEach(() => {
  window.history.replaceState(null, '', '/schedules');
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function showModal(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function close(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    },
  });
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  if (originalShowModal === undefined) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  } else {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal);
  }
  if (originalClose === undefined) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  } else {
    Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
  }
});

function renderPage(
  schedules: Schedule[] = sampleSchedules,
  overrides: Partial<ScheduleServer> = {},
  listImpl?: ScheduleServer['listSchedules'],
  searchAgents?: AgentUIServer['searchAgents'],
  options: { agentId?: string; permissions?: PermissionsServer; withRoutes?: boolean } = {},
) {
  const scheduleServer: ScheduleServer = {
    listSchedules: vi.fn(
      listImpl ??
        (async () => ({
          data: schedules,
        })),
    ),
    getSchedule: vi.fn(),
    createSchedule: vi.fn(),
    updateSchedule: vi.fn(),
    deleteSchedule: vi.fn(),
    listScheduleRuns: vi.fn(async () => []),
    createScheduleRun: vi.fn(),
    ...overrides,
  };
  const server = createMockAgentUIServer({
    searchAgents: searchAgents ?? vi.fn(async () => ({ data: [{ name: 'demo-agent', agentId: 'demo-agent' }] })),
    schedules: scheduleServer,
    ...(options.permissions == null ? {} : { permissions: options.permissions }),
    ...(options.withRoutes ? { sessions: createMockAgentSessionsServer() } : {}),
  });
  const page = (
    <ServerProvider server={server}>
      <ToasterProvider>
        <SchedulesPage {...(options.agentId == null ? {} : { agentId: options.agentId })} />
      </ToasterProvider>
    </ServerProvider>
  );
  if (!options.withRoutes) {
    render(page);
    return { scheduleServer, searchAgents: server.searchAgents };
  }
  render(
    <ResolvedRoutesProvider routes={resolveRoutesConfig()}>
      <ShellModeProvider>{page}</ShellModeProvider>
    </ResolvedRoutesProvider>,
  );
  return { scheduleServer, searchAgents: server.searchAgents };
}

describe('SchedulesPage', () => {
  it('lists schedules in the table', async () => {
    const { scheduleServer, searchAgents } = renderPage();
    expect(await screen.findByRole('heading', { name: 'Agent Schedules' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('daily-digest')).toBeInTheDocument();
    });
    expect(screen.getByRole('columnheader', { name: 'Schedule Name' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Task' })).toBeInTheDocument();
    const task = screen.getByText('summarize');
    fireEvent.mouseEnter(task);
    const taskTooltip = await screen.findByRole('tooltip', { name: 'summarize' });
    expect(within(taskTooltip).getByText('summarize')).toHaveClass(
      'max-h-[min(16rem,calc(100dvh-2rem))]',
      'overflow-y-auto',
    );
    const scheduleNameCell = screen.getByText('daily-digest').closest('td');
    if (scheduleNameCell == null) throw new Error('expected schedule name table cell');
    expect(within(scheduleNameCell).getByText('demo-agent')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('Showing 1')).toBeInTheDocument();
    expect(scheduleServer.listSchedules).toHaveBeenCalledWith(expect.objectContaining({ limit: 25 }));
    // Agent catalog loads only when the filter opens (infinite scroll), not on mount.
    expect(searchAgents).not.toHaveBeenCalled();
  });

  it('sorts the loaded page by schedule name and status', async () => {
    const base = sampleSchedules[0];
    if (base == null) throw new Error('expected a sample schedule');
    const schedules: Schedule[] = [
      { ...base, id: 's-zulu', name: 'zulu-job', status: 'paused' },
      { ...base, id: 's-alpha', name: 'alpha-job', status: 'paused' },
      { ...base, id: 's-mike', name: 'mike-job', status: 'active' },
    ];
    renderPage(schedules);
    await screen.findByText('zulu-job');

    const rowNames = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map(
          row => schedules.find(schedule => row.querySelector('td')?.textContent?.includes(schedule.name))?.name ?? '',
        );

    fireEvent.click(screen.getByRole('button', { name: 'Schedule Name' }));
    expect(rowNames()).toEqual(['alpha-job', 'mike-job', 'zulu-job']);

    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    expect(rowNames()).toEqual(['mike-job', 'zulu-job', 'alpha-job']);
    expect(screen.getByRole('columnheader', { name: 'Status' })).toHaveAttribute('aria-sort', 'ascending');
  });

  it('shows a friendly load error instead of raw fetch failures', async () => {
    renderPage(sampleSchedules, {}, async () => {
      throw new TypeError('Failed to fetch');
    });

    expect(await screen.findByRole('heading', { name: "Couldn't load schedules" })).toBeInTheDocument();
    expect(screen.getByText('Check your connection and try again.')).toBeInTheDocument();
    expect(screen.queryByText('Failed to fetch')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('disables schedule mutations without MANAGE or DELETE', async () => {
    const { scheduleServer } = renderPage(sampleSchedules, {}, undefined, undefined, {
      agentId: 'demo-agent',
      permissions: {
        listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
          data: { type: 'schedule', permissions: { s1: [] } },
        })),
      },
    });

    expect(await screen.findByRole('button', { name: 'New Schedule' })).toBeDisabled();
    expect(await screen.findByRole('button', { name: 'Run daily-digest' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for daily-digest' }));
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeDisabled();
      expect(screen.getByRole('menuitem', { name: 'Pause' })).toBeDisabled();
      expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
    });
    expect(scheduleServer.updateSchedule).not.toHaveBeenCalled();
    expect(scheduleServer.deleteSchedule).not.toHaveBeenCalled();
  });

  it('allows schedule creation with agent USE permission', async () => {
    renderPage(sampleSchedules, {}, undefined, undefined, {
      agentId: 'demo-agent',
      permissions: {
        listPermissions: vi.fn(async ({ resourceType }): Promise<ListPermissionsResponse> => ({
          data:
            resourceType === 'agent'
              ? { type: 'agent', permissions: { 'demo-agent': ['USE'] } }
              : { type: resourceType, permissions: { s1: [] } },
        })),
      },
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'New Schedule' })).toBeEnabled();
    });
    expect(screen.getByRole('button', { name: 'Run daily-digest' })).toBeDisabled();
  });

  it('leaves Create enabled for All agents and gates USE when a specific agent is selected', async () => {
    const listPermissions = vi.fn(async ({ resourceType }): Promise<ListPermissionsResponse> => ({
      data:
        resourceType === 'agent'
          ? { type: 'agent', permissions: { 'demo-agent': [] } }
          : { type: resourceType, permissions: {} },
    }));
    renderPage(sampleSchedules, {}, undefined, undefined, {
      permissions: { listPermissions },
    });

    expect(await screen.findByRole('button', { name: 'New Schedule' })).toBeEnabled();
    expect(listPermissions).not.toHaveBeenCalledWith(
      expect.objectContaining({ resourceType: 'agent', resourceIds: expect.arrayContaining(['demo-agent']) }),
    );

    const filter = screen.getByRole('combobox', { name: 'Filter by agent' });
    fireEvent.focus(filter);
    fireEvent.click(await screen.findByRole('option', { name: 'demo-agent' }));

    await waitFor(() => {
      expect(listPermissions).toHaveBeenCalledWith({
        resourceType: 'agent',
        resourceIds: ['demo-agent'],
      });
      expect(screen.getByRole('button', { name: 'New Schedule' })).toBeDisabled();
    });
  });
  it('locks embedded schedules to the supplied agent', async () => {
    const { scheduleServer } = renderPage(sampleSchedules, {}, undefined, undefined, { agentId: 'demo-agent' });

    await waitFor(() => {
      expect(scheduleServer.listSchedules).toHaveBeenCalledWith(
        expect.objectContaining({ agentIds: ['demo-agent'], limit: 25 }),
      );
    });
    expect(screen.queryByRole('heading', { name: 'Agent Schedules' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Filter by agent' })).not.toBeInTheDocument();
  });

  it('shows empty state when there are no schedules', async () => {
    renderPage([]);
    expect(await screen.findByRole('heading', { name: 'No Schedules Found' })).toBeInTheDocument();
    expect(screen.getByText('Create one to get started.')).toBeInTheDocument();
  });

  it('requests the next page token when Next is clicked', async () => {
    const listSchedules = vi
      .fn()
      .mockResolvedValueOnce({ data: sampleSchedules, nextPageToken: 'page-2' })
      .mockResolvedValueOnce({
        data: [
          {
            ...sampleSchedules[0],
            id: 's2',
            name: 'weekly-digest',
          },
        ],
        previousPageToken: 'page-1',
      });
    renderPage(sampleSchedules, {}, listSchedules);

    expect(await screen.findByText('daily-digest')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

    await waitFor(() => {
      expect(listSchedules).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: 'page-2', limit: 25 }));
    });
    expect(await screen.findByText('weekly-digest')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    await waitFor(() => {
      expect(listSchedules).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: 'page-1', limit: 25 }));
    });
  });

  it('does not apply the previous page cursor while a new page size is loading', async () => {
    let resolveSized: (page: { data: Schedule[] }) => void = () => undefined;
    const listSchedules = vi.fn(async (params: { limit?: number; pageToken?: string }) => {
      if (params.limit === 10) {
        return new Promise<{ data: Schedule[] }>(resolve => {
          resolveSized = resolve;
        });
      }
      return { data: sampleSchedules, nextPageToken: 'page-2' };
    });
    renderPage(sampleSchedules, {}, listSchedules);

    expect(await screen.findByText('daily-digest')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Rows per page' }));
    fireEvent.click(screen.getByRole('option', { name: '10' }));

    const nextPage = screen.getByRole('button', { name: 'Next page' });
    expect(nextPage).toBeDisabled();
    fireEvent.click(nextPage);

    await act(async () => {
      resolveSized({ data: sampleSchedules });
    });
    expect(listSchedules.mock.calls.some(([params]) => params?.limit === 10 && params.pageToken === 'page-2')).toBe(
      false,
    );
  });

  it('ignores run history returned for a stale schedules page', async () => {
    let resolveFirstRuns: (runs: ScheduleRun[]) => void = () => undefined;
    const listSchedules = vi
      .fn()
      .mockResolvedValueOnce({ data: sampleSchedules, nextPageToken: 'page-2' })
      .mockResolvedValueOnce({
        data: [{ ...sampleSchedules[0], id: 's2', name: 'weekly-digest' }],
      });
    const listScheduleRuns = vi.fn(({ scheduleId }: { scheduleId: string }) => {
      if (scheduleId !== 's1') return Promise.resolve([]);
      return new Promise<ScheduleRun[]>(resolve => {
        resolveFirstRuns = resolve;
      });
    });
    renderPage(sampleSchedules, { listScheduleRuns }, listSchedules);

    await screen.findByText('daily-digest');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('weekly-digest')).toBeInTheDocument();

    await act(async () => {
      resolveFirstRuns([
        {
          id: 'stale-run',
          scheduleId: 's1',
          name: 'manual-stale',
          scheduledFor: '2024-06-01T10:00:00.000Z',
          status: 'failed',
          triggeredAt: '2024-06-01T10:00:01.000Z',
          triggeredBy: 'alice',
        },
      ]);
    });
    expect(screen.queryByLabelText(/Failed run at/i)).not.toBeInTheDocument();
  });

  it('filters by agent via agentIds', async () => {
    const { scheduleServer } = renderPage();
    await screen.findByText('daily-digest');

    fireEvent.focus(screen.getByRole('combobox', { name: 'Filter by agent' }));
    fireEvent.click(await screen.findByRole('option', { name: 'demo-agent' }));

    await waitFor(() => {
      expect(scheduleServer.listSchedules).toHaveBeenCalledWith(
        expect.objectContaining({ agentIds: ['demo-agent'], limit: 25 }),
      );
    });
    expect(new URL(window.location.href).searchParams.get('agent')).toBe('demo-agent');
  });

  it('seeds filters from the URL and writes status and search to the query', async () => {
    window.history.replaceState(null, '', '/schedules?agent=demo-agent&status=paused&q=daily');
    const { scheduleServer } = renderPage([
      {
        id: 's1',
        name: 'daily-digest',
        agentId: 'demo-agent',
        agentName: 'demo-agent',
        task: 'summarize',
        cron: '0 9 * * *',
        timezone: 'UTC',
        status: 'paused',
        lastRunAt: null,
      },
    ]);

    await waitFor(() => {
      expect(scheduleServer.listSchedules).toHaveBeenCalledWith(
        expect.objectContaining({ agentIds: ['demo-agent'], limit: 25 }),
      );
    });
    expect(screen.getByPlaceholderText('Search schedules by name')).toHaveValue('daily');
    expect(screen.getByRole('button', { name: 'Filter by status' })).toHaveTextContent('Paused');

    fireEvent.change(screen.getByPlaceholderText('Search schedules by name'), {
      target: { value: 'digest' },
    });
    await waitFor(() => {
      expect(new URL(window.location.href).searchParams.get('q')).toBe('digest');
    });
    expect(new URL(window.location.href).searchParams.get('status')).toBe('paused');
    expect(new URL(window.location.href).searchParams.get('agent')).toBe('demo-agent');
  });

  it('shows the pinned schedule name from the URL and loads that schedule', async () => {
    window.history.replaceState(null, '', '/schedules?scheduleId=s1&q=daily-digest');
    const pinned = sampleSchedules[0];
    if (pinned === undefined) throw new Error('expected sample schedule');
    const { scheduleServer } = renderPage([], {
      getSchedule: vi.fn(async () => pinned),
    });

    expect(await screen.findByText('daily-digest')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search schedules by name')).toHaveValue('daily-digest');
    expect(scheduleServer.getSchedule).toHaveBeenCalledWith({ id: 's1' });
    expect(scheduleServer.listSchedules).not.toHaveBeenCalled();
  });

  it('hides the previous pinned schedule while the next one loads', async () => {
    window.history.replaceState(null, '', '/schedules?scheduleId=s1');
    const current = sampleSchedules[0];
    if (current === undefined) throw new Error('expected sample schedule');
    const next: Schedule = { ...current, id: 's2', name: 'weekly-digest' };
    let resolveNext: (schedule: Schedule) => void = () => undefined;
    renderPage([], {
      getSchedule: vi.fn(async ({ id }: { id: string }) => {
        if (id === 's2') {
          return new Promise<Schedule>(resolve => {
            resolveNext = resolve;
          });
        }
        return current;
      }),
    });

    expect(await screen.findByText('daily-digest')).toBeInTheDocument();
    window.history.pushState(null, '', '/schedules?scheduleId=s2');
    fireEvent(window, new PopStateEvent('popstate'));

    expect(screen.queryByText('daily-digest')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actions for daily-digest' })).not.toBeInTheDocument();

    await act(async () => {
      resolveNext(next);
    });
    expect(await screen.findByText('weekly-digest')).toBeInTheDocument();
  });

  it('fills the search box from the pinned schedule when the URL has no name', async () => {
    window.history.replaceState(null, '', '/schedules?scheduleId=s1');
    const pinned = sampleSchedules[0];
    if (pinned === undefined) throw new Error('expected sample schedule');
    renderPage([], {
      getSchedule: vi.fn(async () => pinned),
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText('Search schedules by name')).toHaveValue('daily-digest');
    });
    expect(new URL(window.location.href).searchParams.get('q')).toBe('daily-digest');
    expect(new URL(window.location.href).searchParams.get('scheduleId')).toBe('s1');
  });

  it('switches to the name filter when the pinned search changes', async () => {
    window.history.replaceState(null, '', '/schedules?scheduleId=s1&q=daily-digest');
    const pinned = sampleSchedules[0];
    if (pinned === undefined) throw new Error('expected sample schedule');
    const other: Schedule = { ...pinned, id: 's2', name: 'weekly-report' };
    const { scheduleServer } = renderPage([pinned, other], {
      getSchedule: vi.fn(async () => pinned),
    });

    expect(await screen.findByText('daily-digest')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search schedules by name'), {
      target: { value: 'weekly' },
    });

    await waitFor(() => {
      expect(scheduleServer.listSchedules).toHaveBeenCalled();
    });
    expect(screen.getByText('weekly-report')).toBeInTheDocument();
    expect(screen.queryByText('daily-digest')).not.toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('scheduleId')).toBeNull();
    expect(new URL(window.location.href).searchParams.get('q')).toBe('weekly');
  });

  it('shows the list with no name filter when the pinned search is cleared', async () => {
    window.history.replaceState(null, '', '/schedules?scheduleId=s1&q=daily-digest');
    const pinned = sampleSchedules[0];
    if (pinned === undefined) throw new Error('expected sample schedule');
    const other: Schedule = { ...pinned, id: 's2', name: 'weekly-report' };
    const { scheduleServer } = renderPage([pinned, other], {
      getSchedule: vi.fn(async () => pinned),
    });

    expect(await screen.findByText('daily-digest')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search schedules by name'), {
      target: { value: '' },
    });

    await waitFor(() => {
      expect(scheduleServer.listSchedules).toHaveBeenCalled();
    });
    expect(screen.getByText('daily-digest')).toBeInTheDocument();
    expect(screen.getByText('weekly-report')).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('scheduleId')).toBeNull();
    expect(new URL(window.location.href).searchParams.get('q')).toBeNull();
  });

  it('drops the pinned schedule when the agent filter changes', async () => {
    window.history.replaceState(null, '', '/schedules?scheduleId=s1&q=daily-digest');
    const pinned = sampleSchedules[0];
    if (pinned === undefined) throw new Error('expected sample schedule');
    const listed: Schedule = { ...pinned, id: 's2', name: 'daily-digest-copy' };
    const { scheduleServer } = renderPage([listed], {
      getSchedule: vi.fn(async () => pinned),
    });

    expect(await screen.findByText('daily-digest')).toBeInTheDocument();
    expect(scheduleServer.listSchedules).not.toHaveBeenCalled();

    fireEvent.focus(screen.getByRole('combobox', { name: 'Filter by agent' }));
    fireEvent.click(await screen.findByRole('option', { name: 'demo-agent' }));

    await waitFor(() => {
      expect(scheduleServer.listSchedules).toHaveBeenCalledWith(
        expect.objectContaining({ agentIds: ['demo-agent'], limit: 25 }),
      );
    });
    expect(new URL(window.location.href).searchParams.get('scheduleId')).toBeNull();
    expect(screen.getByText('daily-digest-copy')).toBeInTheDocument();
    expect(screen.queryByText('daily-digest')).not.toBeInTheDocument();
  });

  it('drops the pinned schedule when the status filter changes', async () => {
    window.history.replaceState(null, '', '/schedules?scheduleId=s1&q=daily-digest');
    const pinned = sampleSchedules[0];
    if (pinned === undefined) throw new Error('expected sample schedule');
    const paused: Schedule = { ...pinned, id: 's2', name: 'daily-digest-paused', status: 'paused' };
    const { scheduleServer } = renderPage([paused], {
      getSchedule: vi.fn(async () => pinned),
    });

    expect(await screen.findByText('daily-digest')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Filter by status' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Paused' }));

    await waitFor(() => {
      expect(scheduleServer.listSchedules).toHaveBeenCalled();
    });
    expect(new URL(window.location.href).searchParams.get('scheduleId')).toBeNull();
    expect(new URL(window.location.href).searchParams.get('status')).toBe('paused');
    expect(screen.getByText('daily-digest-paused')).toBeInTheDocument();
  });

  it('shows run history chips with tooltip labels', async () => {
    renderPage(sampleSchedules, {
      listScheduleRuns: vi.fn(async (): Promise<ScheduleRun[]> => [
        {
          id: 'run-failed',
          scheduleId: 's1',
          name: 'sched-123',
          scheduledFor: '2024-06-01T10:00:00.000Z',
          status: 'failed',
          reason: 'The agent service rejected the scheduled run.',
          triggeredAt: '2024-06-01T10:00:01.000Z',
          triggeredBy: 'alice',
        },
        {
          id: 'run-ok',
          scheduleId: 's1',
          name: 'manual-abc',
          scheduledFor: '2024-06-02T10:00:00.000Z',
          status: 'triggered',
          triggeredAt: '2024-06-02T10:00:01.000Z',
          triggeredBy: 'alice',
        },
        {
          id: 'run-pending',
          scheduleId: 's1',
          name: 'sched-999',
          scheduledFor: '2024-12-31T10:00:00.000Z',
          status: 'scheduled',
          triggeredAt: null,
          triggeredBy: 'alice',
        },
      ]),
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/Failed run at/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Triggered run at/i)).toBeInTheDocument();
    });
    fireEvent.mouseEnter(screen.getByLabelText(/Failed run at/i));
    expect(await screen.findByText('Reason: The agent service rejected the scheduled run.')).toBeInTheDocument();
  });

  it('keeps host params on the new-tab href of a run session chip', async () => {
    window.history.replaceState(null, '', '/schedules?theme=dark');
    renderPage(
      sampleSchedules,
      {
        listScheduleRuns: vi.fn(async (): Promise<ScheduleRun[]> => [
          {
            id: 'run-ok',
            scheduleId: 's1',
            name: 'manual-abc',
            scheduledFor: '2024-06-02T10:00:00.000Z',
            status: 'triggered',
            triggeredAt: '2024-06-02T10:00:01.000Z',
            triggeredBy: 'alice',
            sessionId: 'sess-1',
          },
        ]),
      },
      undefined,
      undefined,
      { withRoutes: true },
    );

    const chip = await screen.findByRole('link', { name: /Open session for/ });
    const href = new URL(chip.getAttribute('href') ?? '', 'http://localhost');
    expect(href.pathname).toBe('/sessions');
    expect(href.searchParams.get('theme')).toBe('dark');
    expect(href.searchParams.get('sessionId')).toBe('sess-1');
    expect(href.searchParams.get('view')).toBe('sessions');
  });

  it('runs a schedule now from the table actions', async () => {
    const createScheduleRun = vi.fn(async () => ({
      id: 'run-manual',
      scheduleId: 's1',
      name: 'manual-abc',
      scheduledFor: '2024-06-02T10:00:00.000Z',
      status: 'triggered' as const,
      triggeredAt: '2024-06-02T10:00:01.000Z',
      triggeredBy: 'alice',
    }));
    const listScheduleRuns = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'run-manual',
          scheduleId: 's1',
          name: 'manual-abc',
          scheduledFor: '2024-06-02T10:00:00.000Z',
          status: 'triggered' as const,
          triggeredAt: '2024-06-02T10:00:01.000Z',
          triggeredBy: 'alice',
        },
      ]);
    const { scheduleServer } = renderPage(sampleSchedules, { createScheduleRun, listScheduleRuns });

    fireEvent.click(await screen.findByRole('button', { name: 'Run daily-digest' }));

    await waitFor(() => {
      expect(createScheduleRun).toHaveBeenCalledWith({ scheduleId: 's1' });
    });
    await waitFor(() => {
      expect(listScheduleRuns).toHaveBeenCalledTimes(2);
    });
    expect(scheduleServer.createScheduleRun).toHaveBeenCalledWith({ scheduleId: 's1' });
  });

  it('deletes only after the confirmation dialog is accepted', async () => {
    const { scheduleServer } = renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for daily-digest' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

    expect(screen.getByRole('dialog', { name: 'Delete schedule' })).toBeInTheDocument();
    expect(scheduleServer.deleteSchedule).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete schedule' })).not.toBeInTheDocument();
    expect(scheduleServer.deleteSchedule).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for daily-digest' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(scheduleServer.deleteSchedule).toHaveBeenCalledWith({ id: 's1' });
    });
  });

  it('reuses the cached schedules list on remount within stale time', async () => {
    const listSchedules = vi.fn(async () => ({ data: sampleSchedules }));
    const scheduleServer: ScheduleServer = {
      listSchedules,
      getSchedule: vi.fn(),
      createSchedule: vi.fn(),
      updateSchedule: vi.fn(),
      deleteSchedule: vi.fn(),
      listScheduleRuns: vi.fn(async () => []),
      createScheduleRun: vi.fn(),
    };
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({ data: [] })),
      schedules: scheduleServer,
    });

    function Harness({ showPage }: { showPage: boolean }) {
      return (
        <ServerProvider server={server}>
          <ToasterProvider>{showPage ? <SchedulesPage /> : null}</ToasterProvider>
        </ServerProvider>
      );
    }

    const { rerender } = render(<Harness showPage />);
    await waitFor(() => {
      expect(screen.getByText('daily-digest')).toBeInTheDocument();
    });
    expect(listSchedules).toHaveBeenCalledTimes(1);

    rerender(<Harness showPage={false} />);
    expect(screen.queryByText('daily-digest')).not.toBeInTheDocument();

    rerender(<Harness showPage />);
    await waitFor(() => {
      expect(screen.getByText('daily-digest')).toBeInTheDocument();
    });
    expect(listSchedules).toHaveBeenCalledTimes(1);
  });

  it('marks the library schedule summary stale after a schedule is deleted', async () => {
    const scheduleServer: ScheduleServer = {
      listSchedules: vi.fn(async () => ({ data: sampleSchedules })),
      getSchedule: vi.fn(),
      createSchedule: vi.fn(),
      updateSchedule: vi.fn(),
      deleteSchedule: vi.fn(),
      listScheduleRuns: vi.fn(async () => []),
      createScheduleRun: vi.fn(),
    };
    let queryClient: ReturnType<typeof useServerQueryClient> | undefined;
    function Capture() {
      queryClient = useServerQueryClient();
      return <SchedulesPage />;
    }
    render(
      <ServerProvider
        server={createMockAgentUIServer({
          searchAgents: vi.fn(async () => ({ data: [] })),
          schedules: scheduleServer,
        })}
      >
        <ToasterProvider>
          <Capture />
        </ToasterProvider>
      </ServerProvider>,
    );
    if (queryClient == null) throw new Error('query client missing');
    const client = queryClient;
    const summaryKey = queryKeys.schedules.forAgents(['demo-agent']);
    await client.fetchQuery({ queryKey: summaryKey, queryFn: async () => [] });

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for daily-digest' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(client.getQueryState(summaryKey)?.isInvalidated).toBe(true);
    });
  });

  it('toasts when pause or delete fails', async () => {
    const updateSchedule = vi.fn(async () => {
      throw new Error('pause failed');
    });
    const deleteSchedule = vi.fn(async () => {
      throw new Error('delete failed');
    });
    renderPage(sampleSchedules, { updateSchedule, deleteSchedule });

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for daily-digest' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pause' }));

    expect(await screen.findByText('pause failed')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for daily-digest' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('delete failed')).toBeInTheDocument();
  });

  it('keeps a failed run list as an error instead of an empty success', async () => {
    const listScheduleRuns = vi.fn(async () => {
      throw new Error('runs down');
    });
    let queryClient: ReturnType<typeof useServerQueryClient> | undefined;
    function Capture() {
      queryClient = useServerQueryClient();
      return <SchedulesPage />;
    }
    render(
      <ServerProvider
        server={createMockAgentUIServer({
          searchAgents: vi.fn(async () => ({ data: [] })),
          schedules: {
            listSchedules: vi.fn(async () => ({ data: sampleSchedules })),
            getSchedule: vi.fn(),
            createSchedule: vi.fn(),
            updateSchedule: vi.fn(),
            deleteSchedule: vi.fn(),
            listScheduleRuns,
            createScheduleRun: vi.fn(),
          },
        })}
      >
        <ToasterProvider>
          <Capture />
        </ToasterProvider>
      </ServerProvider>,
    );

    expect(await screen.findByText("Couldn't load runs")).toBeInTheDocument();
    if (queryClient == null) throw new Error('query client missing');
    expect(queryClient.getQueryState(queryKeys.schedules.runs('s1'))?.status).toBe('error');
  });

  it('keeps pagination when name filter matches nothing on the current page', async () => {
    renderPage(sampleSchedules, {}, async () => ({
      data: sampleSchedules,
      nextPageToken: 'page-2',
    }));

    await screen.findByText('daily-digest');
    fireEvent.change(screen.getByPlaceholderText('Search schedules by name'), {
      target: { value: 'nope' },
    });

    expect(await screen.findByRole('heading', { name: 'No Schedules Found' })).toBeInTheDocument();
    expect(screen.getByText('No schedules match your filters.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeEnabled();
  });

  it('searches agents in the filter', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const agents = [
      { agentId: 'alpha-agent', name: 'alpha-agent' },
      { agentId: 'beta-agent', name: 'beta-agent' },
    ];
    const searchAgents = vi.fn(
      async ({ query, limit = 50 }: { query?: string; limit?: number; pageToken?: string } = {}) => {
        const matched =
          query == null || query === ''
            ? agents
            : agents.filter(agent => agent.name.toLowerCase().includes(query.toLowerCase()));
        return { data: matched.slice(0, limit) };
      },
    );
    renderPage(sampleSchedules, {}, undefined, searchAgents);
    await screen.findByText('daily-digest');

    const filter = screen.getByRole('combobox', { name: 'Filter by agent' });
    fireEvent.focus(filter);
    expect(await screen.findByRole('option', { name: 'All agents' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'alpha-agent' })).toBeInTheDocument();

    fireEvent.change(filter, { target: { value: 'beta' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    await waitFor(() => {
      expect(searchAgents).toHaveBeenCalledWith(expect.objectContaining({ query: 'beta' }));
      expect(screen.getByRole('option', { name: 'beta-agent' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'All agents' })).not.toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'alpha-agent' })).not.toBeInTheDocument();
    });
    vi.useRealTimers();
  });

  it('opens the create drawer from isNew=true then clears the flag', async () => {
    window.history.replaceState(null, '', '/schedules?agent=demo-agent&isNew=true');
    renderPage();

    expect(await screen.findByRole('heading', { name: 'New Schedule' })).toBeInTheDocument();
    await waitFor(() => {
      expect(new URL(window.location.href).searchParams.get('isNew')).toBeNull();
    });
    expect(new URL(window.location.href).searchParams.get('agent')).toBe('demo-agent');
  });

  it('shows Created by when schedules include createdBySubject', async () => {
    const dailyDigest = sampleSchedules[0];
    if (dailyDigest === undefined) throw new Error('expected sample schedule');
    renderPage([
      {
        ...dailyDigest,
        createdBySubject: {
          subjectId: 'u1',
          subjectType: 'user',
          subjectDisplayName: 'bob@example.com',
        },
      },
    ]);
    expect(await screen.findByRole('columnheader', { name: 'Created by' })).toBeInTheDocument();
    expect(screen.getByText('bob@example.com')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="avatar-fallback"]')).toHaveTextContent(/^B$/);
  });

  it('keeps Created by when filters hide the row that has createdBySubject', async () => {
    const dailyDigest = sampleSchedules[0];
    if (dailyDigest === undefined) throw new Error('expected sample schedule');
    renderPage([
      dailyDigest,
      {
        ...dailyDigest,
        id: 's2',
        name: 'weekly-digest',
        createdBySubject: {
          subjectId: 'u1',
          subjectType: 'user',
          subjectDisplayName: 'bob@example.com',
        },
      },
    ]);
    expect(await screen.findByRole('columnheader', { name: 'Created by' })).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search schedules by name'), {
      target: { value: 'daily' },
    });
    expect(screen.getByText('daily-digest')).toBeInTheDocument();
    expect(screen.queryByText('weekly-digest')).not.toBeInTheDocument();
    expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Created by' })).toBeInTheDocument();
  });

  it('hides Created by when no schedule has createdBySubject', async () => {
    renderPage();
    await screen.findByText('daily-digest');
    expect(screen.queryByRole('columnheader', { name: 'Created by' })).not.toBeInTheDocument();
  });
});
