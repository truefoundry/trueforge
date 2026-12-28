// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AgentDetailsPage } from '@/atoms/agent-details/AgentDetailsPage.js';
import { AgentSessions } from '@/atoms/agent-details/AgentSessions.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type {
  AgentDetail,
  AgentMetricsServer,
  ChannelServer,
  CodeSnippet,
  ListPermissionsResponse,
  ScheduleServer,
  Session,
  SessionEventItem,
  SessionListEntry,
} from '@/server/types.js';
import { SlotsProvider, type SlotOverrides } from '@/theme/SlotsProvider.js';
import {
  createMockAgentUIServer,
  createMockCapabilities,
  createMockChannelServer,
  createMockScheduleServer,
} from '../server/mockServer.js';

const intersectionObservers: IntersectionObserverMock[] = [];

class IntersectionObserverMock implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin = '';
  readonly thresholds: readonly number[] = [];
  active = false;

  constructor(readonly callback: IntersectionObserverCallback) {
    intersectionObservers.push(this);
  }

  observe(): void {
    this.active = true;
  }
  unobserve(): void {
    this.active = false;
  }
  disconnect(): void {
    this.active = false;
  }
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

/** Report every live sentinel as visible, as scrolling the list to the bottom would. */
function scrollListToBottom() {
  const rect = new DOMRect(0, 0, 320, 64);
  const entry: IntersectionObserverEntry = {
    boundingClientRect: rect,
    intersectionRatio: 1,
    intersectionRect: rect,
    isIntersecting: true,
    rootBounds: null,
    target: document.createElement('div'),
    time: 0,
  };
  act(() => {
    for (const observer of intersectionObservers) {
      if (observer.active) observer.callback([entry], observer);
    }
  });
}

beforeAll(() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

function mobileMatchMedia(query: string): MediaQueryList {
  return {
    matches: query === '(max-width: 767px)',
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };
}

function withMobileViewport(run: () => Promise<void> | void) {
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: mobileMatchMedia });
  return Promise.resolve(run()).finally(() => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: originalMatchMedia });
  });
}

const detail: AgentDetail = {
  agentId: 'agent-1',
  name: 'release-notes-writer',
  description: 'Produces concise release notes from merged PRs.',
  agentSpec: {
    model: { type: 'fixed', name: 'openai/gpt-5.1', params: { maxTokens: 16000 } },
    instructions: '# Who you are\n\nWrite concise release notes.',
    skills: [{ name: 'release-writing' }],
    mcpServers: [{ name: 'github' }],
  },
};

const snippets: CodeSnippet[] = [
  {
    labelName: 'TypeScript',
    language: 'typescript',
    sampleCode: { stream: 'const stream = true;', nonStream: 'const stream = false;' },
  },
];

const sessionRows: SessionListEntry[] = [
  {
    id: 'sess-1',
    title: 'Release notes draft',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    lastActivityAt: '2026-01-02T00:00:00.000Z',
    metrics: { totalTurns: 2, totalCostInUsd: 0.5, totalDurationMs: 120_000 },
    agentName: 'release-notes-writer',
  },
];

function ShellModeProbe() {
  const shell = useShellMode();
  return (
    <output data-testid="shell-mode">
      {shell.mode.status === 'active'
        ? `${shell.mode.agentId ?? ''}:${String(shell.mode.isMutable)}`
        : shell.mode.status}
    </output>
  );
}

function deferred<T>() {
  let settle: ((value: T) => void) | undefined;
  return {
    promise: new Promise<T>(resolve => {
      settle = resolve;
    }),
    resolve(value: T) {
      settle?.(value);
    },
  };
}

function renderPage({
  getAgent = vi.fn(async () => detail),
  getCodeSnippets = vi.fn(async () => snippets),
  listSessions = vi.fn(async () => ({ data: sessionRows })),
  listSessionEvents = vi.fn(async () => ({ data: [] as SessionEventItem[] })),
  getSession = vi.fn(async (): Promise<Session> => ({
    id: 'sess-1',
    title: 'From getSession',
    isMutable: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    // Distinct from list-row metrics so the strip proves it uses getSession.
    metrics: { totalTurns: 4, totalCostInUsd: 1.25, totalDurationMs: 90_000 },
  })),
  withSessions = true,
  metrics,
  schedules,
  channels,
  overrides,
  initialEntries = ['/library/agent-1'],
  serverOverrides,
}: {
  getAgent?: () => Promise<AgentDetail>;
  getCodeSnippets?: () => Promise<CodeSnippet[]>;
  listSessions?: () => Promise<{ data: SessionListEntry[] }>;
  listSessionEvents?: () => Promise<{ data: SessionEventItem[] }>;
  getSession?: () => Promise<Session>;
  withSessions?: boolean;
  metrics?: AgentMetricsServer;
  schedules?: ScheduleServer;
  channels?: ChannelServer;
  overrides?: SlotOverrides;
  initialEntries?: string[];
  serverOverrides?: Parameters<typeof createMockAgentUIServer>[0];
} = {}) {
  const server = createMockAgentUIServer({
    getSession,
    ...(withSessions ? { sessions: { getAgent, getCodeSnippets, listSessions, listSessionEvents } } : {}),
    ...(metrics == null ? {} : { metrics }),
    ...(schedules == null ? {} : { schedules }),
    ...(channels == null ? {} : { channels }),
    ...serverOverrides,
  });
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <SlotsProvider overrides={overrides}>
        <ServerProvider server={server}>
          <ShellModeProvider>
            <AgentDetailsPage agentId="agent-1" />
            <ShellModeProbe />
          </ShellModeProvider>
        </ServerProvider>
      </SlotsProvider>
    </MemoryRouter>,
  );
  return { getAgent, getCodeSnippets, listSessions, listSessionEvents, getSession, server };
}

describe('AgentDetailsPage', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    intersectionObservers.length = 0;
  });

  it('loads Overview and renders agent details', async () => {
    const { getAgent } = renderPage();

    expect(await screen.findByText('release-notes-writer')).toBeInTheDocument();
    expect(await screen.findByText('Produces concise release notes from merged PRs.')).toBeInTheDocument();
    expect(await screen.findByText('Write concise release notes.')).toBeInTheDocument();
    expect(await screen.findByText('github')).toBeInTheDocument();
    expect(await screen.findByText('release-writing')).toBeInTheDocument();
    expect(getAgent).toHaveBeenCalledTimes(1);
  });

  it('shows overflow actions (Edit in menu, not a standalone Edit button) and deletes after confirm', async () => {
    const deleteAgent = vi.fn(async () => {});
    renderPage({ serverOverrides: { deleteAgent } });

    expect(await screen.findByRole('button', { name: 'Chat with agent' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit agent' })).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for release-notes-writer' }));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Clone' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

    expect(screen.getByRole('dialog', { name: 'Delete agent' })).toBeInTheDocument();
    expect(screen.getByText(/including any schedules for this agent/)).toBeInTheDocument();
    expect(deleteAgent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete agent' })).not.toBeInTheDocument();
    expect(deleteAgent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for release-notes-writer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(deleteAgent).toHaveBeenCalledWith({ agentName: 'release-notes-writer' });
    });
  });

  it('allows Try with USE while keeping Edit disabled without MANAGE', async () => {
    renderPage({
      serverOverrides: {
        permissions: {
          listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
            data: { type: 'agent', permissions: { 'agent-1': ['USE'] } },
          })),
        },
      },
    });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Chat with agent' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Chat with agent' }));
    expect(screen.getByTestId('shell-mode')).toHaveTextContent('agent-1:false');

    fireEvent.click(screen.getByRole('button', { name: 'Actions for release-notes-writer' }));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeDisabled();
  });

  it('renders tab bodies through SlotProvider overrides', async () => {
    renderPage({ overrides: { AgentOverview: () => <div>Custom overview</div> } });
    expect(await screen.findByText('Custom overview')).toBeInTheDocument();
  });

  it('shows the Metrics tab when supported and renders it through slots', async () => {
    renderPage({
      metrics: {
        getCharts: vi.fn(async () => []),
        getMeters: vi.fn(async () => []),
        getChartData: vi.fn(async () => ({ step: '3600', graphs: [] })),
      },
      overrides: { AgentMetrics: () => <div>Custom metrics</div> },
    });

    fireEvent.click(await screen.findByRole('tab', { name: 'Metrics' }));
    expect(screen.getByText('Custom metrics')).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('tab')).toBe('metrics');
  });

  it('shows the metrics time range at the end of the active tab row and reloads metrics', async () => {
    const getMeters = vi.fn(async () => []);
    renderPage({
      metrics: {
        getCharts: vi.fn(async () => []),
        getMeters,
        getChartData: vi.fn(async () => ({ step: '3600', graphs: [] })),
      },
      overrides: {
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
            Set metrics range
          </button>
        ),
      },
    });

    expect(screen.queryByRole('button', { name: 'Set metrics range' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('tab', { name: 'Metrics' }));

    const filter = screen.getByRole('button', { name: 'Set metrics range' });
    const tablist = screen.getByRole('tablist', { name: 'Agent details' });
    expect(tablist).not.toContainElement(filter);
    expect(tablist.parentElement).toContainElement(filter);
    expect(filter.parentElement).toHaveClass('ml-auto');

    fireEvent.click(filter);
    await waitFor(() =>
      expect(getMeters).toHaveBeenLastCalledWith({
        agentId: 'agent-1',
        startTimestamp: '2026-08-20T00:00:00.000Z',
        endTimestamp: '2026-08-21T00:00:00.000Z',
      }),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(screen.queryByRole('button', { name: 'Set metrics range' })).not.toBeInTheDocument();
  });

  it('honors tab=metrics when the metrics port is available', async () => {
    window.history.replaceState(null, '', '/library/agent-1?tab=metrics');
    renderPage({
      initialEntries: ['/library/agent-1?tab=metrics'],
      metrics: {
        getCharts: vi.fn(async () => []),
        getMeters: vi.fn(async () => []),
        getChartData: vi.fn(async () => ({ step: '3600', graphs: [] })),
      },
      overrides: { AgentMetrics: () => <div>Metrics deep link</div> },
    });

    expect(await screen.findByRole('tab', { name: 'Metrics' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Metrics deep link')).toBeInTheDocument();
  });

  it('shows an agent-scoped Schedules tab when supported', async () => {
    renderPage({
      schedules: createMockScheduleServer(),
      overrides: {
        SchedulesPage: ({ agentId }) => <div>Schedules for {agentId}</div>,
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for release-notes-writer' }));
    expect(screen.queryByRole('menuitem', { name: 'Manage Schedules' })).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole('tab', { name: 'Schedules' }));
    expect(screen.getByText('Schedules for agent-1')).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('tab')).toBe('schedules');
    expect(new URL(window.location.href).searchParams.get('agent')).toBeNull();
  });

  it('shows an agent-scoped Channels tab when supported', async () => {
    renderPage({
      channels: createMockChannelServer(),
      overrides: {
        ChannelsPage: ({ agentId }) => <div>Channels for {agentId}</div>,
      },
    });

    fireEvent.click(await screen.findByRole('tab', { name: 'Chat Channels' }));
    expect(screen.getByText('Channels for agent-1')).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('tab')).toBe('channels');
  });

  it('falls back to Overview for a channels deep link when the channels flag is off', async () => {
    window.history.replaceState(null, '', '/library/agent-1?tab=channels&agentId=agent-1');
    const getCapabilities = vi.fn(async () => ({ data: createMockCapabilities({ channels: { enabled: false } }) }));
    renderPage({
      initialEntries: ['/library/agent-1?tab=channels&agentId=agent-1'],
      channels: createMockChannelServer(),
      serverOverrides: { getCapabilities },
      overrides: { ChannelsPage: () => <div>Channels mounted</div> },
    });

    await screen.findByText('Write concise release notes.');
    expect(getCapabilities).toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: 'Chat Channels' })).not.toBeInTheDocument();
    expect(screen.queryByText('Channels mounted')).not.toBeInTheDocument();
  });

  it('shows a desktop-only notice for Sessions and Schedules tabs on mobile', async () => {
    await withMobileViewport(async () => {
      const { listSessions } = renderPage({
        schedules: createMockScheduleServer(),
        channels: createMockChannelServer(),
        overrides: {
          AgentSessions: () => <div>Sessions mounted</div>,
          SchedulesPage: () => <div>Schedules mounted</div>,
          ChannelsPage: () => <div>Channels mounted</div>,
        },
      });

      await screen.findByText('release-notes-writer');
      fireEvent.click(screen.getByRole('tab', { name: 'Sessions' }));
      expect(await screen.findByRole('heading', { name: 'Best viewed on desktop' })).toBeInTheDocument();
      expect(screen.queryByText('Sessions mounted')).not.toBeInTheDocument();
      expect(listSessions).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('tab', { name: 'Schedules' }));
      expect(await screen.findByRole('heading', { name: 'Best viewed on desktop' })).toBeInTheDocument();
      expect(screen.queryByText('Schedules mounted')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('tab', { name: 'Chat Channels' }));
      expect(await screen.findByRole('heading', { name: 'Best viewed on desktop' })).toBeInTheDocument();
      expect(screen.queryByText('Channels mounted')).not.toBeInTheDocument();
    });
  });

  it('shows a desktop-only notice for a deep-linked Sessions tab on mobile', async () => {
    await withMobileViewport(async () => {
      window.history.replaceState(null, '', '/library/agent-1?tab=sessions&agentId=agent-1');
      const { listSessions } = renderPage({
        initialEntries: ['/library/agent-1?tab=sessions&agentId=agent-1'],
        overrides: {
          AgentSessions: () => <div>Sessions mounted</div>,
        },
      });

      expect(await screen.findByRole('tab', { name: 'Sessions' })).toHaveAttribute('aria-selected', 'true');
      expect(await screen.findByRole('heading', { name: 'Best viewed on desktop' })).toBeInTheDocument();
      expect(screen.queryByText('Sessions mounted')).not.toBeInTheDocument();
      expect(listSessions).not.toHaveBeenCalled();
    });
  });

  it('shows a desktop-only notice for a deep-linked Schedules tab on mobile', async () => {
    await withMobileViewport(async () => {
      window.history.replaceState(null, '', '/library/agent-1?tab=schedules&agentId=agent-1');
      renderPage({
        initialEntries: ['/library/agent-1?tab=schedules&agentId=agent-1'],
        schedules: createMockScheduleServer(),
        overrides: {
          SchedulesPage: () => <div>Schedules mounted</div>,
        },
      });

      expect(await screen.findByRole('tab', { name: 'Schedules' })).toHaveAttribute('aria-selected', 'true');
      expect(await screen.findByRole('heading', { name: 'Best viewed on desktop' })).toBeInTheDocument();
      expect(screen.queryByText('Schedules mounted')).not.toBeInTheDocument();
    });
  });

  it('opens the create schedule drawer after redirecting from + Schedule', async () => {
    window.history.replaceState(null, '', '/library/agent-1?agentId=agent-1&tab=schedules&isNew=true');
    renderPage({
      initialEntries: ['/library/agent-1?agentId=agent-1&tab=schedules&isNew=true'],
      schedules: createMockScheduleServer(),
    });

    expect(await screen.findByRole('heading', { name: 'New Schedule' })).toBeInTheDocument();
    await waitFor(() => {
      expect(new URL(window.location.href).searchParams.get('isNew')).toBeNull();
    });
  });

  it('loads code snippets lazily and retains them across tab changes', async () => {
    const { getCodeSnippets } = renderPage();
    await screen.findByText('release-notes-writer');
    expect(getCodeSnippets).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: 'Use In Code' }));
    expect(await screen.findByText('const stream = true;')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Non-stream' }));
    expect(screen.getByText('const stream = false;')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Use In Code' }));
    expect(await screen.findByText('const stream = true;')).toBeInTheDocument();
    expect(getCodeSnippets).toHaveBeenCalledTimes(1);
  });

  it('loads the Sessions tab list scoped to the agent', async () => {
    const { listSessions } = renderPage();
    await screen.findByText('release-notes-writer');
    fireEvent.click(screen.getByRole('tab', { name: 'Sessions' }));
    expect(await screen.findByText('Release notes draft')).toBeInTheDocument();
    expect(screen.getByText('Select a session to view details')).toBeInTheDocument();
    expect(listSessions).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'agent-1', order: 'desc', limit: 20 }),
    );
  });

  it('shows a single empty screen when the agent has no sessions', async () => {
    renderPage({
      listSessions: vi.fn(async () => ({ data: [] })),
    });
    await screen.findByText('release-notes-writer');
    fireEvent.click(screen.getByRole('tab', { name: 'Sessions' }));
    expect(await screen.findByText('No Sessions Found')).toBeInTheDocument();
    expect(screen.getByText('There are no sessions available at the moment.')).toBeInTheDocument();
    expect(screen.queryByText('Select a session to view details')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Resize session list')).not.toBeInTheDocument();
  });

  it('ignores a stale list response after the agent filter changes', async () => {
    const first = deferred<{ data: SessionListEntry[] }>();
    const second = deferred<{ data: SessionListEntry[] }>();
    const listSessions = vi.fn((request?: { agentId?: string }) =>
      request?.agentId === 'agent-1' ? first.promise : second.promise,
    );
    const server = createMockAgentUIServer({
      sessions: {
        getAgent: vi.fn(async () => detail),
        getCodeSnippets: vi.fn(async () => snippets),
        listSessions,
        listSessionEvents: vi.fn(async () => ({ data: [] })),
      },
    });
    const ui = (agentId: string) => (
      <SlotsProvider>
        <ServerProvider server={server}>
          <ShellModeProvider>
            <AgentSessions agentId={agentId} />
          </ShellModeProvider>
        </ServerProvider>
      </SlotsProvider>
    );
    const view = render(ui('agent-1'));
    view.rerender(ui('agent-2'));

    await act(async () => {
      second.resolve({
        data: [
          {
            id: 'sess-2',
            title: 'Second agent session',
            createdAt: '2026-01-03T00:00:00.000Z',
            updatedAt: '2026-01-03T00:01:00.000Z',
            lastActivityAt: '2026-01-03T00:01:00.000Z',
            metrics: { totalTurns: 1, totalCostInUsd: 0, totalDurationMs: 1000 },
            agentName: 'second-agent',
          },
        ],
      });
    });
    expect(await screen.findByText('Second agent session')).toBeInTheDocument();

    await act(async () => {
      first.resolve({ data: sessionRows });
    });
    expect(screen.queryByText('Release notes draft')).not.toBeInTheDocument();
  });

  it('does not paginate with the previous filter page token', async () => {
    const second = deferred<{ data: SessionListEntry[] }>();
    const listSessions = vi.fn((request?: { agentId?: string; pageToken?: string }) =>
      request?.agentId === 'agent-1'
        ? Promise.resolve({ data: sessionRows, nextPageToken: 'agent-1-next' })
        : second.promise,
    );
    const server = createMockAgentUIServer({
      sessions: {
        getAgent: vi.fn(async () => detail),
        getCodeSnippets: vi.fn(async () => snippets),
        listSessions,
        listSessionEvents: vi.fn(async () => ({ data: [] })),
      },
    });
    const ui = (agentId: string) => (
      <SlotsProvider>
        <ServerProvider server={server}>
          <ShellModeProvider>
            <AgentSessions agentId={agentId} />
          </ShellModeProvider>
        </ServerProvider>
      </SlotsProvider>
    );
    const view = render(ui('agent-1'));
    expect(await screen.findByText('Release notes draft')).toBeInTheDocument();

    view.rerender(ui('agent-2'));
    scrollListToBottom();

    expect(listSessions).toHaveBeenCalledTimes(2);
    expect(listSessions).not.toHaveBeenCalledWith(expect.objectContaining({ pageToken: 'agent-1-next' }));

    await act(async () => {
      second.resolve({ data: [] });
    });
  });

  it('loads the next page when the list is scrolled to the bottom', async () => {
    const nextPage = deferred<{ data: SessionListEntry[] }>();
    const listSessions = vi.fn((request?: { pageToken?: string }) =>
      request?.pageToken == null
        ? Promise.resolve({ data: sessionRows, nextPageToken: 'next-page' })
        : nextPage.promise,
    );
    renderPage({ listSessions });
    await screen.findByText('release-notes-writer');
    fireEvent.click(screen.getByRole('tab', { name: 'Sessions' }));
    expect(await screen.findByText('Release notes draft')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading more sessions' })).not.toBeInTheDocument();

    scrollListToBottom();

    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(2));
    expect(listSessions).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: 'next-page' }));
    expect(screen.getByRole('status', { name: 'Loading more sessions' })).toBeInTheDocument();

    await act(async () => {
      nextPage.resolve({
        data: sessionRows.map(row => ({ ...row, id: 'sess-2', title: 'Second page session' })),
      });
    });
    expect(await screen.findByText('Second page session')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading more sessions' })).not.toBeInTheDocument();
  });

  it('keeps loaded rows visible when loading another page fails', async () => {
    const listSessions = vi.fn(async (request?: { pageToken?: string }) => {
      if (request?.pageToken != null) throw new Error('network error');
      return { data: sessionRows, nextPageToken: 'next-page' };
    });
    renderPage({ listSessions });
    await screen.findByText('release-notes-writer');
    fireEvent.click(screen.getByRole('tab', { name: 'Sessions' }));
    expect(await screen.findByText('Release notes draft')).toBeInTheDocument();

    scrollListToBottom();
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Release notes draft')).toBeInTheDocument();
    expect(screen.queryByText('Sessions could not be loaded.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry loading sessions' }));
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(3));
  });

  it('opens the Sessions tab and selected session from the share URL', async () => {
    window.history.replaceState(null, '', '/library/agent-1?sessionId=sess-1&agentId=agent-1');
    const { getSession, listSessionEvents } = renderPage({
      overrides: { AgentSessionTimelineContainer: () => <div>timeline-body</div> },
    });
    expect(await screen.findByRole('tab', { name: 'Sessions' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => {
      expect(getSession).toHaveBeenCalledWith({ sessionId: 'sess-1' });
      expect(listSessionEvents).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'sess-1' }));
    });
    expect(await screen.findByText('timeline-body')).toBeInTheDocument();
  });

  it('stays on Overview when the URL only has an unrelated chat sessionId', async () => {
    window.history.replaceState(null, '', '/library/agent-1?sessionId=chat-sess');
    renderPage();
    expect(await screen.findByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Sessions' })).toHaveAttribute('aria-selected', 'false');
  });

  it('honors tab= in the URL and writes it when the user switches tabs', async () => {
    window.history.replaceState(null, '', '/library/agent-1?tab=code&agentId=agent-1&sessionId=stale');
    const { getCodeSnippets } = renderPage();
    expect(await screen.findByRole('tab', { name: 'Use In Code' })).toHaveAttribute('aria-selected', 'true');
    await screen.findByText('const stream = true;');
    expect(getCodeSnippets).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    const params = new URL(window.location.href).searchParams;
    expect(params.get('tab')).toBe('overview');
    expect(params.get('agentId')).toBe('agent-1');
    expect(params.get('sessionId')).toBeNull();
  });

  it('clears agent share state when Escape closes details', async () => {
    window.history.replaceState(
      null,
      '',
      '/?agentId=agent-1&tab=sessions&sessionId=sess-1&view=sessions&s_tw=2592000000',
    );
    renderPage({ initialEntries: ['/?agentId=agent-1&tab=sessions&sessionId=sess-1&view=sessions&s_tw=2592000000'] });
    await screen.findByText('release-notes-writer');

    fireEvent.keyDown(window, { key: 'Escape' });

    const params = new URL(window.location.href).searchParams;
    expect(params.get('agentId')).toBeNull();
    expect(params.get('tab')).toBeNull();
    expect(params.get('sessionId')).toBeNull();
    expect(params.get('view')).toBeNull();
    expect(params.get('s_tw')).toBeNull();
  });

  it('loads session metadata from getSession when a row is selected', async () => {
    const { getSession, listSessionEvents } = renderPage({
      overrides: { AgentSessionTimelineContainer: () => <div>timeline-body</div> },
    });
    await screen.findByText('release-notes-writer');
    fireEvent.click(screen.getByRole('tab', { name: 'Sessions' }));
    fireEvent.click(await screen.findByText('Release notes draft'));
    await waitFor(() => {
      expect(getSession).toHaveBeenCalledWith({ sessionId: 'sess-1' });
      expect(listSessionEvents).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'sess-1' }));
    });
    expect(await screen.findByText('From getSession')).toBeInTheDocument();
    expect(screen.getByText('timeline-body')).toBeInTheDocument();
  });

  it('passes getSession duration and cost into the selected session detail', async () => {
    renderPage({
      overrides: {
        AgentSessionTimelineContainer: ({ sessionMetrics }) => (
          <div>{`${String(sessionMetrics?.totalDurationMs)}ms, $${String(sessionMetrics?.totalCostInUsd)}`}</div>
        ),
      },
    });
    await screen.findByText('release-notes-writer');
    fireEvent.click(screen.getByRole('tab', { name: 'Sessions' }));
    fireEvent.click(await screen.findByText('Release notes draft'));

    expect(await screen.findByText('90000ms, $1.25')).toBeInTheDocument();
  });

  it('asks the timeline to follow a running turn and refreshes the session once it settles', async () => {
    const createdAt = '2026-01-01T00:00:00.000Z';
    const created: SessionEventItem = {
      turnId: 'turn-1',
      event: { type: 'turn.created', id: 'e1', turnId: 'turn-1', input: [], createdAt },
    };
    let finished = false;
    const getSession = vi.fn(async (): Promise<Session> => ({
      id: 'sess-1',
      isMutable: false,
      createdAt,
      updatedAt: finished ? '2026-01-03T00:00:00.000Z' : '2026-01-02T00:00:00.000Z',
      lastTurnDetails: { id: 'turn-1', state: { status: finished ? 'done' : 'running' } },
    }));
    const doneEvent = {
      type: 'turn.done' as const,
      id: 'e3',
      state: { status: 'done' as const, completedAt: createdAt },
      createdAt,
    };
    const listSessionEvents = vi.fn(async () => ({
      data: finished ? [{ turnId: 'turn-1', event: doneEvent }, created] : [created],
    }));
    const { listSessions } = renderPage({
      getSession,
      listSessionEvents,
      overrides: {
        AgentSessionTimelineContainer: ({ sessionId, events, liveStream }) => (
          <button type="button" onClick={() => liveStream?.onSettled(sessionId)}>
            {`events=${events.length} live=${liveStream?.turnId ?? 'none'}`}
          </button>
        ),
      },
    });
    await screen.findByText('release-notes-writer');
    fireEvent.click(screen.getByRole('tab', { name: 'Sessions' }));
    fireEvent.click(await screen.findByText('Release notes draft'));

    const timeline = await screen.findByText('events=1 live=turn-1');
    const listCalls = vi.mocked(listSessions).mock.calls.length;
    finished = true;
    fireEvent.click(timeline);

    expect(await screen.findByText('events=2 live=none')).toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(listSessions).mock.calls.length).toBeGreaterThan(listCalls));
  });

  it('shows the shared unavailable state without the optional server', () => {
    renderPage({ withSessions: false });
    expect(screen.getByRole('heading', { name: 'Agent details unavailable' })).toBeInTheDocument();
  });

  it('shows the shared unavailable state when loading fails', async () => {
    renderPage({ getAgent: vi.fn(async () => Promise.reject(new Error('not found'))) });
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Agent details unavailable' })).toBeInTheDocument();
    });
  });
});
