// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AnalyticsProvider } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { AgentsLibrary } from '@/atoms/AgentsLibrary.js';
import { AgentsLibraryButton } from '@/atoms/AgentsLibraryButton.js';
import { CenteredModal } from '@/atoms/primitives/CenteredModal.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type { AgentUIServer, ListPermissionsResponse } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import {
  createMockAgentMetricsServer,
  createMockAgentSessionsServer,
  createMockAgentUIServer,
  createMockCapabilities,
  createMockChannelServer,
  createMockScheduleServer,
} from '../server/mockServer.js';

vi.mock('react-chartjs-2', () => {
  function SparklineLine({
    options,
    role,
    'aria-label': ariaLabel,
  }: {
    options?: {
      onHover?: (event: { native: Event | null }, elements: Array<{ index: number }>) => void;
    };
    role?: string;
    'aria-label'?: string;
  }) {
    const handlePointerMove = (event: { nativeEvent: Event }) => {
      options?.onHover?.({ native: event.nativeEvent }, [{ index: 0 }]);
    };
    return (
      <canvas role={role} aria-label={ariaLabel} onMouseMove={handlePointerMove} onTouchMove={handlePointerMove} />
    );
  }
  return { Line: SparklineLine };
});

beforeAll(() => {
  // jsdom does not implement HTMLDialogElement showModal/close.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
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

function mockServer(
  agents: Array<{
    name: string;
    agentId: string;
    description?: string;
    agentSpec?: {
      model: { type: 'fixed'; name: string };
      skills?: Array<{ id: string; name: string }>;
      mcpServers?: Array<{ id: string; name: string }>;
    };
    createdBySubject?: {
      subjectId: string;
      subjectType: string;
      subjectDisplayName: string;
    };
  }> = [{ name: 'alpha-agent', agentId: 'alpha-agent' }],
): AgentUIServer {
  return createMockAgentUIServer({
    searchAgents: vi.fn(async () => ({ data: agents })),
  });
}

function renderLibrary(
  ui: ReactNode,
  {
    server = mockServer(),
    agentConfig,
    track,
  }: {
    server?: AgentUIServer;
    agentConfig?: Parameters<typeof ShellModeProvider>[0]['agentConfig'];
    track?: (eventName: string, data?: Record<string, string | number | boolean | undefined>) => void;
  } = {},
) {
  const tree = (
    <SlotsProvider>
      <ServerProvider server={server}>
        <ShellModeProvider agentConfig={agentConfig}>{ui}</ShellModeProvider>
      </ServerProvider>
    </SlotsProvider>
  );
  return render(track != null ? <AnalyticsProvider track={track}>{tree}</AnalyticsProvider> : tree);
}

function LibraryHarness({ children, onSelectAgent }: { children?: ReactNode; onSelectAgent?: (name: string) => void }) {
  const shell = useShellMode();
  return (
    <>
      <button type="button" onClick={() => shell.setLibraryOpen(true)}>
        Open library
      </button>
      <output data-testid="library-agent-id">{shell.libraryAgentId ?? ''}</output>
      <AgentsLibrary onSelectAgent={onSelectAgent} />
      {children}
    </>
  );
}

describe('CenteredModal', () => {
  it('opens with desktop-centered and mobile bottom-sheet classes', () => {
    render(
      <CenteredModal open onOpenChange={() => undefined} title="Demo">
        <p>body</p>
      </CenteredModal>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Demo' });
    expect(dialog).toHaveAttribute('open');
    expect(dialog.className).toContain('mt-auto');
    expect(dialog.className).toContain('md:m-auto');
    expect(dialog.className).toContain('rounded-t-xl');
    expect(dialog.className).toContain('md:rounded-xl');
    expect(dialog.className).toContain('md:max-w-5xl');
    expect(screen.getByText('body')).toBeInTheDocument();
  });

  it('closes via the close button', () => {
    const onOpenChange = vi.fn();
    render(
      <CenteredModal open onOpenChange={onOpenChange} title="Demo">
        <p>body</p>
      </CenteredModal>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('AgentsLibrary', () => {
  it('sorts the loaded page by agent name', async () => {
    const server = mockServer([
      { name: 'zulu-agent', agentId: 'zulu-agent' },
      { name: 'alpha-agent', agentId: 'alpha-agent' },
      { name: 'mike-agent', agentId: 'mike-agent' },
    ]);
    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));
    await screen.findByText('zulu-agent');

    const rowNames = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map(row => row.querySelector('td')?.textContent ?? '');

    const agentButton = screen.getByRole('button', { name: 'Agent' });
    fireEvent.click(agentButton);
    expect(rowNames()).toEqual(['alpha-agent', 'mike-agent', 'zulu-agent']);
    expect(screen.getByRole('columnheader', { name: 'Agent' })).toHaveAttribute('aria-sort', 'ascending');

    fireEvent.click(agentButton);
    expect(rowNames()).toEqual(['zulu-agent', 'mike-agent', 'alpha-agent']);
  });

  it('shows a friendly load error instead of raw fetch failures', async () => {
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    });
    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    expect(await screen.findByRole('heading', { name: "Couldn't load agents" })).toBeInTheDocument();
    expect(screen.getByText('Check your connection and try again.')).toBeInTheDocument();
    expect(screen.queryByText('Failed to fetch')).not.toBeInTheDocument();
    expect(screen.queryByText('Failed to load agents.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('opens agent details from the row only when the optional server is available', async () => {
    window.history.replaceState(null, '', '/library?theme=dark&sessionId=stale&view=sessions&s_sts=1&s_ets=2');
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({ data: [{ name: 'alpha-agent', agentId: 'agent-1' }] })),
      sessions: {
        getAgent: vi.fn(),
        getCodeSnippets: vi.fn(),
        listSessions: vi.fn(async () => ({ data: [] })),
        listSessionEvents: vi.fn(async () => ({ data: [] })),
      },
    });
    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Open alpha-agent' }));
    expect(screen.getByTestId('library-agent-id')).toHaveTextContent('agent-1');
    const params = new URL(window.location.href).searchParams;
    expect(params.get('theme')).toBe('dark');
    expect(params.get('agentId')).toBe('agent-1');
    expect(params.get('tab')).toBe('overview');
    expect(params.get('sessionId')).toBeNull();
    expect(params.get('view')).toBeNull();
    expect(params.get('s_sts')).toBeNull();
    expect(params.get('s_ets')).toBeNull();
  });

  it('lists agents and selects a named agent (Try = immutable)', async () => {
    const server = mockServer([
      {
        name: 'alpha-agent',
        agentId: 'alpha-agent',
        description: 'Alpha handles triage.',
        agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-4.1' } },
      },
      { name: 'beta-agent', agentId: 'beta-agent' },
    ]);
    const onSelectAgent = vi.fn();
    const track = vi.fn();

    renderLibrary(<LibraryHarness onSelectAgent={onSelectAgent} />, { server, track });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));
    expect(screen.getByRole('heading', { name: 'Agents Registry' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Chat with agent alpha-agent' })).toBeInTheDocument();
    });
    expect(screen.getByText('gpt-4.1')).toBeInTheDocument();
    expect(screen.getByText('no tools')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Chat with agent beta-agent' }));
    expect(onSelectAgent).toHaveBeenCalledWith('beta-agent');
    expect(track).toHaveBeenCalledWith(
      AnalyticsEvents.Library.AGENT_TRIED,
      expect.objectContaining({ agent_id: 'beta-agent', agent_name: 'beta-agent' }),
    );
    expect(track.mock.calls.some(call => call[0] === AnalyticsEvents.Library.CLOSED)).toBe(false);
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Agents Registry' })).not.toBeInTheDocument();
    });
  });

  it('renders agents as cards on mobile instead of a table', async () => {
    await withMobileViewport(async () => {
      const server = createMockAgentUIServer({
        searchAgents: vi.fn(async () => ({
          data: [
            {
              name: 'alpha-agent',
              agentId: 'alpha-agent',
              description: 'Alpha handles triage.',
              agentSpec: {
                model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
                skills: [{ id: 's1', name: 'Skill' }],
                mcpServers: [{ id: 'm1', name: 'Connector' }],
              },
            },
          ],
        })),
        sessions: createMockAgentSessionsServer(),
        schedules: createMockScheduleServer(),
      });

      renderLibrary(<LibraryHarness />, { server });
      fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Chat with agent alpha-agent' })).toBeInTheDocument();
      });

      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      expect(screen.queryByRole('columnheader')).not.toBeInTheDocument();

      const cards = screen.getAllByRole('listitem');
      expect(cards).toHaveLength(1);
      const card = cards[0]!;
      expect(within(card).getByRole('button', { name: 'Open alpha-agent' })).toBeInTheDocument();
      expect(within(card).getByRole('button', { name: 'Chat with agent alpha-agent' })).toBeInTheDocument();
      expect(within(card).getByLabelText('openai/gpt-4.1')).toBeInTheDocument();
      expect(within(card).getByText('1 MCP')).toBeInTheDocument();
      expect(within(card).getByText('1 skill')).toBeInTheDocument();
      expect(within(card).getByLabelText('MCP: Connector')).toBeInTheDocument();
      expect(within(card).getByLabelText('Skills: Skill')).toBeInTheDocument();
      // Description is tooltip-only; creator nests under the name instead.
      expect(within(card).queryByText('Alpha handles triage.')).not.toBeInTheDocument();

      const addSchedule = await within(card).findByRole('button', { name: 'Add schedule for alpha-agent' });
      expect(addSchedule).toBeVisible();
      expect(addSchedule).toHaveClass('inline-flex');
    });
  });

  it('keeps Chat visible and skips name-echo descriptions under the agent title', async () => {
    const longDescription = `${'Lorem ipsum dolor sit amet, '.repeat(20)}consectetur.`;
    const server = mockServer([
      {
        name: 'verbose-agent',
        agentId: 'verbose-agent',
        description: longDescription,
        agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-4.1' } },
      },
      {
        name: 'echo-agent',
        agentId: 'echo-agent',
        description: 'echo-agent',
        agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-4.1' } },
      },
    ]);

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Chat with agent verbose-agent' })).toBeInTheDocument();
    });
    expect(screen.getByRole('columnheader', { name: 'Agent' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Configuration' })).toBeInTheDocument();
    // Description is tooltip-only on the name; name-echo descriptions stay hidden.
    expect(screen.queryByText(longDescription)).not.toBeInTheDocument();
    expect(screen.queryByText('echo-agent', { selector: '.text-xs' })).not.toBeInTheDocument();
  });

  it('shows Edit/Clone/Delete when composer is enabled and agentSpec is present', async () => {
    const server = mockServer([
      {
        name: 'writer',
        agentId: 'writer-id',
        agentSpec: {
          model: { type: 'fixed' as const, name: 'openai-main/gpt-4.1' },
          skills: [{ id: 's1', name: 'Skill' }],
        },
      },
      { name: 'try-only', agentId: 'try-only' },
    ]);

    renderLibrary(<LibraryHarness />, {
      server,
      agentConfig: { mode: 'AgentLibraryWithComposer' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    const actions = await screen.findByRole('button', { name: 'Actions for writer' });
    fireEvent.click(actions);
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Clone' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
    fireEvent.click(actions); // close without dismissing the library (Escape closes library)

    // No spec → Edit/Clone hidden; Delete still available.
    fireEvent.click(screen.getByRole('button', { name: 'Actions for try-only' }));
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Clone' })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chat with agent try-only' })).toBeInTheDocument();
  });

  it('keeps Chat and Clone available with USE while disabling Edit and Delete', async () => {
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({
        data: [
          {
            name: 'shared-agent',
            agentId: 'shared-id',
            agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-5' } },
          },
        ],
      })),
      permissions: {
        listPermissions: vi.fn(async ({ resourceType }): Promise<ListPermissionsResponse> =>
          resourceType === 'tenant'
            ? { data: { type: 'tenant', permissions: { agent: ['CREATE'] } } }
            : { data: { type: 'agent', permissions: { 'shared-id': ['USE'] } } },
        ),
      },
      sessions: createMockAgentSessionsServer(),
      schedules: createMockScheduleServer(),
    });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Chat with agent shared-agent' })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for shared-agent' }));
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeDisabled();
      expect(screen.getByRole('menuitem', { name: 'Manage Schedules' })).toBeEnabled();
      expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
    });
    expect(screen.getByRole('menuitem', { name: 'Clone' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for shared-agent' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Add schedule for shared-agent' })).toBeEnabled();
    });
  });

  it('keeps Clone enabled without USE (read-only agent permissions)', async () => {
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({
        data: [
          {
            name: 'shared-agent',
            agentId: 'shared-id',
            agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-5' } },
          },
        ],
      })),
      permissions: {
        listPermissions: vi.fn(async ({ resourceType }): Promise<ListPermissionsResponse> =>
          resourceType === 'tenant'
            ? { data: { type: 'tenant', permissions: { agent: ['CREATE'] } } }
            : { data: { type: 'agent', permissions: { 'shared-id': [] } } },
        ),
      },
      sessions: createMockAgentSessionsServer(),
      schedules: createMockScheduleServer(),
    });

    renderLibrary(<LibraryHarness />, {
      server,
      agentConfig: { mode: 'AgentLibraryWithComposer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for shared-agent' }));
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeDisabled();
      expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
    });
    expect(screen.getByRole('menuitem', { name: 'Clone' })).toBeEnabled();
  });

  it('opens Clone Agent drawer on Clone, creates on save, and opens the cloned agent', async () => {
    const saveAgent = vi.fn(async () => ({ agentId: 'writer-clone-id' }));
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({
        data: [
          {
            name: 'writer',
            agentId: 'writer-id',
            description: 'Writes release notes.',
            agentSpec: { model: { type: 'fixed' as const, name: 'openai-main/gpt-4.1' } },
          },
        ],
      })),
      saveAgent,
      deleteAgent: vi.fn(async () => {}),
      sessions: createMockAgentSessionsServer(),
    });

    renderLibrary(<LibraryHarness />, {
      server,
      agentConfig: { mode: 'AgentLibraryWithComposer' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for writer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clone' }));

    const drawer = await screen.findByRole('dialog', { name: 'Clone Agent' });
    expect(within(drawer).getByLabelText('Agent name')).toHaveValue('writer-clone');
    expect(within(drawer).getByLabelText('Description')).toHaveValue('Writes release notes.');
    expect(saveAgent).not.toHaveBeenCalled();

    fireEvent.click(within(drawer).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(saveAgent).toHaveBeenCalledWith({
        agentName: 'writer-clone',
        description: 'Writes release notes.',
        agentSpec: { model: { type: 'fixed' as const, name: 'openai-main/gpt-4.1' } },
        intent: 'create',
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Clone Agent' })).not.toBeInTheDocument();
      expect(screen.getByTestId('library-agent-id')).toHaveTextContent('writer-clone-id');
    });
  });

  it('deletes an agent only after the confirmation dialog is accepted', async () => {
    const deleteAgent = vi.fn(async () => {});
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({
        data: [
          {
            name: 'writer',
            agentId: 'writer-id',
            agentSpec: { model: { type: 'fixed' as const, name: 'openai-main/gpt-4.1' } },
          },
        ],
      })),
      deleteAgent,
    });

    renderLibrary(<LibraryHarness />, {
      server,
      agentConfig: { mode: 'AgentLibraryWithComposer' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for writer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

    expect(screen.getByRole('dialog', { name: 'Delete agent' })).toBeInTheDocument();
    expect(screen.getByText(/including any schedules for this agent/)).toBeInTheDocument();
    expect(deleteAgent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete agent' })).not.toBeInTheDocument();
    expect(deleteAgent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for writer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(deleteAgent).toHaveBeenCalledWith({ agentName: 'writer' });
    });
    expect(screen.getByRole('heading', { name: 'Agents Registry' })).toBeInTheDocument();
  });

  it('shows model and tools summary under a Configuration column with tooltips', async () => {
    const server = mockServer([
      {
        name: 'algo-art',
        agentId: 'algo-art',
        agentSpec: {
          model: { type: 'fixed' as const, name: 'openai/gpt-5-5' },
          skills: [{ id: 's1', name: 'paint' }],
          mcpServers: [{ id: 'm1', name: 'github' }],
        },
      },
      {
        name: 'model-only',
        agentId: 'model-only',
        agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-4.1' } },
      },
      { name: 'bare', agentId: 'bare' },
    ]);

    renderLibrary(<LibraryHarness />, {
      server,
      agentConfig: { mode: 'AgentLibraryWithComposer' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await waitFor(() => {
      expect(screen.getByRole('columnheader', { name: 'Configuration' })).toBeInTheDocument();
    });
    expect(screen.getByLabelText('openai/gpt-5-5')).toBeInTheDocument();
    expect(screen.getByText('gpt-5-5')).toBeInTheDocument();
    expect(screen.getByText('1 MCP')).toBeInTheDocument();
    expect(screen.getByText('1 skill')).toBeInTheDocument();
    expect(screen.getByLabelText('MCP: github')).toBeInTheDocument();
    expect(screen.getByLabelText('Skills: paint')).toBeInTheDocument();
    expect(screen.getByText('no tools')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chat with agent bare' })).toBeInTheDocument();
    expect(screen.getByLabelText('Configuration unavailable for bare')).toBeInTheDocument();
  });

  it('hides Edit when composer is disabled (AgentLibrary only)', async () => {
    const server = mockServer([
      {
        name: 'writer',
        agentId: 'writer',
        agentSpec: { model: { type: 'fixed' as const, name: 'openai-main/gpt-4.1' } },
      },
    ]);

    renderLibrary(<LibraryHarness />, {
      server,
      agentConfig: { mode: 'AgentLibrary' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Chat with agent writer' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Actions for writer' })).not.toBeInTheDocument();
  });

  it('shows create-one guidance when there are no agents yet', async () => {
    const server = mockServer([]);

    renderLibrary(<LibraryHarness />, { server });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'No Agents Found' })).toBeInTheDocument();
      expect(screen.getByText('Build one in a chat, then save it as an agent.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Build Now' })).toBeInTheDocument();
    });
  });

  it('opens New Agent from Build Now on the empty registry', async () => {
    const server = mockServer([]);

    function Probe() {
      const shell = useShellMode();
      return (
        <>
          <LibraryHarness />
          <span data-testid="create-agent">
            {shell.mode.status === 'active' && shell.mode.isCreateAgent ? 'yes' : 'no'}
          </span>
          <span data-testid="library-open">{shell.libraryOpen ? 'open' : 'closed'}</span>
        </>
      );
    }

    renderLibrary(<Probe />, { server });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Build Now' }));

    await waitFor(() => {
      expect(screen.getByTestId('create-agent')).toHaveTextContent('yes');
      expect(screen.getByTestId('library-open')).toHaveTextContent('closed');
    });
  });

  it('shows a no-matches message (not the create-one guidance) when a search returns nothing', async () => {
    const server = mockServer([]);

    renderLibrary(<LibraryHarness />, { server });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    fireEvent.change(screen.getByPlaceholderText('Search agents'), { target: { value: 'zzz' } });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'No Agents Found' })).toBeInTheDocument();
      expect(screen.getByText('zzz')).toBeInTheDocument();
      expect(screen.getByText(/No search results found for/)).toBeInTheDocument();
    });
    expect(screen.queryByText('Build one in a chat, then save it as an agent.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Build Now' })).not.toBeInTheDocument();
  });

  it('seeds search from agent_name on first paint and keeps the URL in sync', async () => {
    window.history.replaceState(null, '', '/library?agent_name=ask-ai-clone&theme=dark');
    const searchAgents = vi.fn(async ({ query }: { query?: string } = {}) => ({
      data: query === 'ask-ai-clone' ? [{ name: 'ask-ai-clone', agentId: 'agent-clone' }] : [],
    }));
    const server = createMockAgentUIServer({ searchAgents });

    function DeepLinkLibrary() {
      const shell = useShellMode();
      useEffect(() => {
        shell.setLibraryOpen(true);
      }, [shell]);
      if (!shell.libraryOpen) return null;
      return <AgentsLibrary />;
    }

    renderLibrary(<DeepLinkLibrary />, { server });

    expect(await screen.findByPlaceholderText('Search agents')).toHaveValue('ask-ai-clone');
    expect(new URL(window.location.href).searchParams.get('agent_name')).toBe('ask-ai-clone');
    await waitFor(() => {
      expect(searchAgents).toHaveBeenCalled();
    });
    // First enabled fetch must already use the deep-link name (no unfiltered preamble).
    expect(searchAgents.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ query: 'ask-ai-clone' }));
    expect(await screen.findByRole('button', { name: 'Chat with agent ask-ai-clone' })).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('theme')).toBe('dark');

    fireEvent.change(screen.getByPlaceholderText('Search agents'), { target: { value: '' } });
    await waitFor(() => {
      expect(new URL(window.location.href).searchParams.get('agent_name')).toBeNull();
    });
    expect(new URL(window.location.href).searchParams.get('theme')).toBe('dark');
  });

  it('closes via Escape', () => {
    const track = vi.fn();
    renderLibrary(<LibraryHarness />, { track });

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));
    expect(screen.getByRole('heading', { name: 'Agents Registry' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: 'Agents Registry' })).not.toBeInTheDocument();
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Library.CLOSED, undefined);
  });
});

describe('AgentsLibraryButton', () => {
  it('opens the Agents panel from the trigger', async () => {
    const server = mockServer([{ name: 'alpha-agent', agentId: 'alpha-agent' }]);
    const track = vi.fn();

    renderLibrary(
      <>
        <AgentsLibraryButton />
        <AgentsLibrary />
      </>,
      { server, track },
    );

    fireEvent.click(screen.getByRole('button', { name: /Agents/ }));
    expect(screen.getByRole('heading', { name: 'Agents Registry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Agents/ })).toHaveAttribute('aria-current', 'page');
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Library.OPENED, undefined);
    fireEvent.click(screen.getByRole('button', { name: /Agents/ }));
    expect(track).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Chat with agent alpha-agent' })).toBeInTheDocument();
    });
  });

  it('re-fetches the agent count when agentsListEpoch bumps', async () => {
    const searchAgents = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ name: 'alpha', agentId: 'alpha' }] })
      .mockResolvedValueOnce({
        data: [
          { name: 'alpha', agentId: 'alpha' },
          { name: 'beta', agentId: 'beta' },
        ],
      });
    const server = createMockAgentUIServer({ searchAgents });

    function Invalidate() {
      const shell = useShellMode();
      return (
        <button type="button" onClick={() => shell.invalidateAgentsList()}>
          Invalidate
        </button>
      );
    }

    renderLibrary(
      <>
        <AgentsLibraryButton />
        <Invalidate />
      </>,
      { server },
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Agents \(1\)/ })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Invalidate' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Agents \(2\)/ })).toBeInTheDocument();
    });
    expect(searchAgents).toHaveBeenCalledTimes(2);
  });

  it('shows 50+ when the first page has a next token', async () => {
    const agents = Array.from({ length: 50 }, (_, i) => ({
      name: `agent-${i}`,
      agentId: `agent-${i}`,
    }));
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({ data: agents, nextPageToken: 'tok_2' })),
    });

    renderLibrary(<AgentsLibraryButton />, { server });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Agents \(50\+\)/ })).toBeInTheDocument();
    });
  });

  it('does not fetch agent count when compact', () => {
    const searchAgents = vi.fn(async () => ({ data: [{ name: 'alpha', agentId: 'alpha' }] }));
    const server = createMockAgentUIServer({ searchAgents });

    renderLibrary(<AgentsLibraryButton compact />, { server });

    expect(screen.getByRole('button', { name: 'Agents' })).toBeInTheDocument();
    expect(searchAgents).not.toHaveBeenCalled();
  });

  it('routes schedule actions to the agent Schedules tab', async () => {
    const listSchedules = vi.fn(async () => ({
      data: [
        {
          id: 's1',
          name: 'job-a',
          agentId: 'alpha-agent',
          agentName: 'alpha-agent',
          task: 't',
          cron: '0 9 * * *',
          timezone: 'UTC',
          status: 'paused' as const,
          lastRunAt: null,
        },
        {
          id: 's2',
          name: 'job-b',
          agentId: 'alpha-agent',
          agentName: 'alpha-agent',
          task: 't',
          cron: '0 10 * * *',
          timezone: 'UTC',
          status: 'active' as const,
          lastRunAt: null,
        },
      ],
    }));
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({
        data: [
          { name: 'alpha-agent', agentId: 'alpha-agent' },
          { name: 'beta-agent', agentId: 'beta-agent' },
        ],
      })),
      sessions: {
        getAgent: vi.fn(),
        getCodeSnippets: vi.fn(),
        listSessions: vi.fn(async () => ({ data: [] })),
        listSessionEvents: vi.fn(async () => ({ data: [] })),
      },
      schedules: {
        listSchedules,
        getSchedule: vi.fn(),
        createSchedule: vi.fn(),
        updateSchedule: vi.fn(),
        deleteSchedule: vi.fn(),
        listScheduleRuns: vi.fn(async () => []),
        createScheduleRun: vi.fn(),
      },
    });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await waitFor(() => {
      expect(listSchedules).toHaveBeenCalledWith(
        expect.objectContaining({ agentIds: ['alpha-agent', 'beta-agent'], limit: 25 }),
      );
    });

    const badge = await screen.findByRole('button', { name: /schedules for alpha-agent/ });
    expect(badge).toHaveTextContent('1 Active');
    expect(badge).toHaveTextContent('1 Paused');
    expect(badge).toHaveAccessibleName('1 active, 1 paused schedules for alpha-agent');
    expect(screen.getByText('1 Active').parentElement?.querySelectorAll('svg')).toHaveLength(1);
    expect(screen.getByText('1 Paused').parentElement?.querySelectorAll('svg')).toHaveLength(2);

    fireEvent.mouseEnter(screen.getByText('1 Active').parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('job-b');
    fireEvent.mouseLeave(screen.getByText('1 Active').parentElement!);

    fireEvent.mouseEnter(screen.getByText('1 Paused').parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('job-a');
    fireEvent.mouseLeave(screen.getByText('1 Paused').parentElement!);

    const addSchedule = screen.getByRole('button', { name: 'Add schedule for beta-agent' });
    expect(addSchedule).toHaveTextContent('Schedule');

    fireEvent.click(addSchedule);
    expect(screen.getByTestId('library-agent-id')).toHaveTextContent('beta-agent');
    expect(new URL(window.location.href).searchParams.get('agentId')).toBe('beta-agent');
    expect(new URL(window.location.href).searchParams.get('tab')).toBe('schedules');
    expect(new URL(window.location.href).searchParams.get('agent')).toBeNull();
    expect(new URL(window.location.href).searchParams.get('isNew')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /schedules for alpha-agent/ }));
    expect(screen.getByTestId('library-agent-id')).toHaveTextContent('alpha-agent');
    expect(new URL(window.location.href).searchParams.get('agentId')).toBe('alpha-agent');
    expect(new URL(window.location.href).searchParams.get('tab')).toBe('schedules');
    expect(new URL(window.location.href).searchParams.get('isNew')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for alpha-agent' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Manage Schedules' }));
    expect(screen.getByTestId('library-agent-id')).toHaveTextContent('alpha-agent');
    expect(new URL(window.location.href).searchParams.get('tab')).toBe('schedules');
  });

  it('does not show an empty-schedules action before schedule counts load', async () => {
    let releaseSchedules!: () => void;
    const schedulesGate = new Promise<void>(resolve => {
      releaseSchedules = resolve;
    });
    const listSchedules = vi.fn(async () => {
      await schedulesGate;
      return { data: [] };
    });
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({ data: [{ name: 'alpha-agent', agentId: 'alpha-agent' }] })),
      schedules: {
        listSchedules,
        getSchedule: vi.fn(),
        createSchedule: vi.fn(),
        updateSchedule: vi.fn(),
        deleteSchedule: vi.fn(),
        listScheduleRuns: vi.fn(async () => []),
        createScheduleRun: vi.fn(),
      },
    });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await screen.findByRole('button', { name: 'Chat with agent alpha-agent' });
    expect(screen.getByLabelText('Schedule count unavailable for alpha-agent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add schedule for alpha-agent' })).not.toBeInTheDocument();

    releaseSchedules();
    expect(await screen.findByRole('button', { name: 'Add schedule for alpha-agent' })).toBeInTheDocument();
  });

  it('disables next page when the current page is short', async () => {
    renderLibrary(<LibraryHarness />, { server: mockServer([{ name: 'alpha-agent', agentId: 'alpha-agent' }]) });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await screen.findByRole('button', { name: 'Chat with agent alpha-agent' });
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  });

  it('paginates with next and previous and resets page token when page size changes', async () => {
    const all = Array.from({ length: 30 }, (_, i) => ({
      name: `agent-${String(i).padStart(2, '0')}`,
      agentId: `agent-${i}`,
    }));
    const searchAgents = vi.fn(async ({ limit = 25, pageToken }: { limit?: number; pageToken?: string } = {}) => {
      if (pageToken === 'tok_2') {
        return { data: all.slice(25), previousPageToken: 'tok_1' };
      }
      const data = all.slice(0, limit);
      return {
        data,
        ...(data.length < all.length ? { nextPageToken: 'tok_2' } : {}),
      };
    });
    const server = createMockAgentUIServer({ searchAgents });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await screen.findByRole('button', { name: 'Chat with agent agent-00' });
    expect(searchAgents).toHaveBeenLastCalledWith({ query: undefined, limit: 25 });
    expect(screen.getByRole('button', { name: 'Next page' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(searchAgents).toHaveBeenLastCalledWith({ query: undefined, limit: 25, pageToken: 'tok_2' });
    });
    await screen.findByRole('button', { name: 'Chat with agent agent-25' });
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    await waitFor(() => {
      expect(searchAgents).toHaveBeenLastCalledWith({ query: undefined, limit: 25, pageToken: 'tok_1' });
    });
    await screen.findByRole('button', { name: 'Chat with agent agent-00' });

    // A revisited page is served from the cache.
    const callsBeforeRevisit = searchAgents.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByRole('button', { name: 'Chat with agent agent-25' });
    expect(searchAgents).toHaveBeenCalledTimes(callsBeforeRevisit);

    // PopoverSelect: open rows-per-page and pick 10 (away from default 25)
    fireEvent.click(screen.getByRole('button', { name: 'Rows per page' }));
    fireEvent.click(await screen.findByRole('option', { name: '10' }));
    await waitFor(() => {
      expect(searchAgents).toHaveBeenLastCalledWith({ query: undefined, limit: 10 });
    });
  });

  it('nests creator under the agent name when createdBySubject is present', async () => {
    const server = mockServer([
      {
        name: 'alpha-agent',
        agentId: 'alpha-agent',
        createdBySubject: {
          subjectId: 'u1',
          subjectType: 'user',
          subjectDisplayName: 'alice@example.com',
        },
      },
    ]);
    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    expect(await screen.findByRole('columnheader', { name: 'Agent' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Created by' })).not.toBeInTheDocument();
    expect(screen.getByText('alice@example.com')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="avatar-fallback"]')).toHaveTextContent(/^A$/);
  });

  it('omits creator chrome when no agent has createdBySubject', async () => {
    renderLibrary(<LibraryHarness />, { server: mockServer() });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));
    await screen.findByRole('button', { name: 'Chat with agent alpha-agent' });
    expect(screen.queryByRole('columnheader', { name: 'Created by' })).not.toBeInTheDocument();
    expect(document.querySelector('[data-slot="avatar-fallback"]')).not.toBeInTheDocument();
  });

  it('shows total spend and sessions sparkline when metrics are available', async () => {
    const getMeters = vi.fn(async () => [
      {
        name: 'total_sessions',
        aggregateValue: 7,
        createdByMeAggregateValue: 3,
        description: 'Total sessions',
        unit: 'count',
      },
      {
        name: 'total_cost_in_usd',
        aggregateValue: 4.5,
        createdByMeAggregateValue: 1.2,
        description: 'Total cost',
        unit: '$',
      },
      {
        name: 'cost_per_session_in_usd',
        aggregateValue: 0.375,
        createdByMeAggregateValue: 0.4,
        description: 'Cost per session',
        unit: '$',
      },
    ]);
    const getChartData = vi.fn(async () => ({
      step: '86400',
      graphs: [
        {
          name: 'sessions_over_time',
          displayName: 'Sessions',
          description: 'Daily sessions',
          unit: 'count',
          chartType: 'line' as const,
          graphLines: [
            {
              name: 'sessions',
              values: [
                { timestamp: '2026-10-01T00:00:00.000Z', value: 1 },
                { timestamp: '2026-10-02T00:00:00.000Z', value: 4 },
                { timestamp: '2026-10-03T00:00:00.000Z', value: 2 },
              ],
            },
          ],
        },
      ],
    }));
    const listSessions = vi.fn(async () => ({
      data: [
        {
          id: 'sess-1',
          createdAt: '2026-10-18T12:00:00.000Z',
          updatedAt: '2026-10-18T12:30:00.000Z',
          lastActivityAt: '2026-10-18T12:30:00.000Z',
          metrics: { totalTurns: 1, totalDurationMs: 1000 },
        },
      ],
    }));
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({
        data: [
          {
            name: 'metrics-agent',
            agentId: 'metrics-agent',
            agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-4.1' } },
          },
        ],
      })),
      sessions: createMockAgentSessionsServer({ listSessions }),
      metrics: createMockAgentMetricsServer({ getMeters, getChartData }),
    });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    expect(await screen.findByRole('columnheader', { name: 'Total Spend' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Sessions, 30d' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Your / Total Spend, 30d' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Daily, 14d' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Last run' })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(getMeters).toHaveBeenCalled();
      expect(getChartData).toHaveBeenCalledWith(expect.objectContaining({ chartName: 'sessions_over_time' }));
    });

    const totalSpend = await screen.findByLabelText('Total spend $4.50');
    expect(totalSpend).toHaveTextContent('$4.50');
    expect(screen.queryByText('$0.38 per session')).not.toBeInTheDocument();
    fireEvent.mouseEnter(totalSpend);
    const spendTooltip = await screen.findByRole('tooltip');
    expect(spendTooltip).toHaveTextContent('Your spend $1.20');
    expect(spendTooltip).toHaveTextContent('Total spend $4.50');
    expect(spendTooltip).toHaveTextContent('Cost per session $0.38');
    expect(spendTooltip).not.toHaveTextContent("Your spend / spend across every user's sessions on this agent.");
    expect(spendTooltip).not.toHaveTextContent('The agent-wide total is only visible to people who manage this agent.');
    fireEvent.mouseLeave(totalSpend);

    expect(await screen.findByLabelText('7 sessions')).toHaveTextContent('7');
    const sparkline = screen.getByRole('img', { name: 'Daily sessions over 30 days for metrics-agent' });
    expect(sparkline.tagName).toBe('CANVAS');
    fireEvent.mouseMove(sparkline, { clientX: 0, clientY: 8 });
    const utcDay = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date('2026-10-01T00:00:00.000Z'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(utcDay);
    expect(screen.getByRole('tooltip')).toHaveTextContent('1 session');
    fireEvent.mouseLeave(sparkline);
    fireEvent.touchMove(sparkline, { touches: [{ clientX: 4, clientY: 8 }] });
    expect(await screen.findByRole('tooltip')).toHaveTextContent('1 session');
    expect(listSessions).not.toHaveBeenCalledWith(expect.objectContaining({ agentId: 'metrics-agent', limit: 1 }));
  });

  it('dashes the total spend when the viewer may not see other users sessions', async () => {
    const getMeters = vi.fn(async () => [
      {
        name: 'total_cost_in_usd',
        aggregateValue: null,
        createdByMeAggregateValue: 1.2,
        description: 'Total cost',
        unit: '$',
      },
      {
        name: 'cost_per_session_in_usd',
        aggregateValue: null,
        createdByMeAggregateValue: 0.4,
        description: 'Cost per session',
        unit: '$',
      },
    ]);
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({
        data: [
          {
            name: 'metrics-agent',
            agentId: 'metrics-agent',
            agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-4.1' } },
          },
        ],
      })),
      metrics: createMockAgentMetricsServer({ getMeters }),
    });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    const totalSpend = await screen.findByLabelText('Total spend unavailable for metrics-agent');
    expect(totalSpend).toHaveTextContent('—');
    expect(screen.queryByLabelText('Your spend $1.20')).not.toBeInTheDocument();
    expect(screen.queryByText('$0.40 per session')).not.toBeInTheDocument();
    fireEvent.mouseEnter(totalSpend);
    const spendTooltip = await screen.findByRole('tooltip');
    expect(spendTooltip).toHaveTextContent('Your spend $1.20');
    expect(spendTooltip).toHaveTextContent('Total spend —');
    expect(spendTooltip).toHaveTextContent('Cost per session $0.40');
    expect(spendTooltip).toHaveTextContent('The agent-wide total is only visible to people who manage this agent.');
  });

  it('shows a connected chat channel and opens the tab', async () => {
    const listChannels = vi.fn(async () => ({
      data: [
        {
          id: 'ch-1',
          agentId: 'alpha-agent',
          agentName: 'alpha-agent',
          status: 'active' as const,
          manifest: {
            type: 'slack' as const,
            appId: 'A0123PROD01',
            teamId: 'T07ABC12345',
            signingSecret: '***',
            botToken: '***',
            continuesConversation: true,
          },
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-10T12:00:00.000Z',
        },
      ],
    }));
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({
        data: [
          { name: 'alpha-agent', agentId: 'alpha-agent' },
          { name: 'beta-agent', agentId: 'beta-agent' },
        ],
      })),
      sessions: {
        getAgent: vi.fn(),
        getCodeSnippets: vi.fn(),
        listSessions: vi.fn(async () => ({ data: [] })),
        listSessionEvents: vi.fn(async () => ({ data: [] })),
      },
      channels: createMockChannelServer({ listChannels }),
    });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await waitFor(() => {
      expect(listChannels).toHaveBeenCalledWith(expect.objectContaining({ agentIds: ['alpha-agent', 'beta-agent'] }));
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Open chat channel for alpha-agent' }));
    expect(screen.getByTestId('library-agent-id')).toHaveTextContent('alpha-agent');
    expect(new URL(window.location.href).searchParams.get('tab')).toBe('channels');
    expect(new URL(window.location.href).searchParams.get('channelIsNew')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add chat channel for beta-agent' }));
    expect(screen.getByTestId('library-agent-id')).toHaveTextContent('beta-agent');
    expect(new URL(window.location.href).searchParams.get('channelIsNew')).toBe('true');
  });

  it('hides the channels column and skips the channel request when the channels flag is off', async () => {
    const listChannels = vi.fn(async () => ({ data: [] }));
    const server = createMockAgentUIServer({
      getCapabilities: async () => ({ data: createMockCapabilities({ channels: { enabled: false } }) }),
      searchAgents: vi.fn(async () => ({ data: [{ name: 'alpha-agent', agentId: 'alpha-agent' }] })),
      channels: createMockChannelServer({ listChannels }),
    });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await screen.findByRole('button', { name: 'Chat with agent alpha-agent' });
    expect(screen.queryByRole('columnheader', { name: /channel/i })).not.toBeInTheDocument();
    expect(listChannels).not.toHaveBeenCalled();
  });

  it('shows every chat channel returned for an agent', async () => {
    const channel = {
      agentId: 'alpha-agent',
      agentName: 'alpha-agent',
      status: 'active' as const,
      manifest: {
        type: 'slack' as const,
        teamId: 'T07ABC12345',
        signingSecret: '***',
        botToken: '***',
        continuesConversation: true,
      },
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-10T12:00:00.000Z',
    };
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({ data: [{ name: 'alpha-agent', agentId: 'alpha-agent' }] })),
      sessions: {
        getAgent: vi.fn(),
        getCodeSnippets: vi.fn(),
        listSessions: vi.fn(async () => ({ data: [] })),
        listSessionEvents: vi.fn(async () => ({ data: [] })),
      },
      channels: createMockChannelServer({
        listChannels: async () => ({
          data: [
            { ...channel, id: 'ch-1', manifest: { ...channel.manifest, appId: 'A0123PROD01' } },
            {
              ...channel,
              id: 'ch-2',
              status: 'paused' as const,
              manifest: { ...channel.manifest, appId: 'A0456PROD02' },
            },
          ],
        }),
      }),
    });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    expect(
      await screen.findByRole('button', { name: 'Open chat channel A0123PROD01 for alpha-agent' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open chat channel A0456PROD02 for alpha-agent' })).toBeInTheDocument();
    expect(screen.queryByText('A0123PROD01')).not.toBeInTheDocument();
    expect(screen.queryByText('A0456PROD02')).not.toBeInTheDocument();
  });

  it('hides + Add when the caller cannot manage the agent', async () => {
    const server = createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({ data: [{ name: 'alpha-agent', agentId: 'alpha-agent' }] })),
      sessions: {
        getAgent: vi.fn(),
        getCodeSnippets: vi.fn(),
        listSessions: vi.fn(async () => ({ data: [] })),
        listSessionEvents: vi.fn(async () => ({ data: [] })),
      },
      channels: createMockChannelServer({ listChannels: async () => ({ data: [] }) }),
      permissions: {
        listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
          data: { type: 'agent', permissions: { 'alpha-agent': ['USE'] } },
        })),
      },
    });

    renderLibrary(<LibraryHarness />, { server });
    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    await screen.findByRole('button', { name: 'Chat with agent alpha-agent' });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Add chat channel for alpha-agent' })).not.toBeInTheDocument();
    });
  });
});
