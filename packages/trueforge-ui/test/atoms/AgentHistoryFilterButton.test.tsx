// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentHistoryFilterButton } from '@/atoms/AgentHistoryFilterButton.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type { AgentUIServer } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { createMockAgentUIServer } from '../server/mockServer.js';

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    },
  });
});

function mockServer(partial: Partial<AgentUIServer> = {}): AgentUIServer {
  return createMockAgentUIServer({
    searchAgents: async () => ({
      data: [
        { name: 'From SDK', agentId: 'from-sdk' },
        { name: 'Other', agentId: 'other' },
      ],
    }),
    ...partial,
  });
}

function FilterProbe() {
  const shell = useShellMode();
  const filter = shell.historyAgentFilter;
  return (
    <>
      <span data-testid="filter-value">{filter == null ? 'all' : `${filter.agentName}:${filter.intent}`}</span>
      <span data-testid="runtime-key">{shell.runtimeKey}</span>
      <span data-testid="pending-session">{shell.pendingSessionId ?? 'none'}</span>
      <button type="button" onClick={() => shell.openHistorySession({ sessionId: 'draft-session', isMutable: true })}>
        Open draft session
      </button>
    </>
  );
}

function wrap({
  agentConfig,
  server,
}: {
  agentConfig?: Parameters<typeof ShellModeProvider>[0]['agentConfig'];
  server?: AgentUIServer | null;
}) {
  return function Wrapper({ children }: { children: ReactNode }) {
    const tree = (
      <SlotsProvider>
        <ShellModeProvider agentConfig={agentConfig}>
          {children}
          <FilterProbe />
        </ShellModeProvider>
      </SlotsProvider>
    );
    if (server == null) return tree;
    return <ServerProvider server={server}>{tree}</ServerProvider>;
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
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

describe('AgentHistoryFilterButton', () => {
  it('renders nothing when library is disabled', () => {
    render(<AgentHistoryFilterButton />, {
      wrapper: wrap({ agentConfig: { mode: 'SingleAgent', name: 'locked' }, server: mockServer() }),
    });
    expect(screen.queryByRole('button', { name: /Filter chat history/i })).not.toBeInTheDocument();
  });

  it('opens popover and sets history filter on agent click', async () => {
    const searchAgents = vi.fn(async () => ({
      data: [
        { name: 'From SDK', agentId: 'from-sdk' },
        { name: 'Other', agentId: 'other' },
      ],
    }));
    const server = mockServer({ searchAgents });
    render(<AgentHistoryFilterButton />, {
      wrapper: wrap({ agentConfig: { mode: 'AgentLibraryWithComposer' }, server }),
    });

    expect(screen.getByTestId('filter-value')).toHaveTextContent('all');
    expect(screen.queryByTestId('history-filter-active-dot')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open draft session' }));
    const runtimeKeyBeforeFilter = screen.getByTestId('runtime-key').textContent;
    expect(screen.getByTestId('pending-session')).toHaveTextContent('draft-session');

    fireEvent.click(screen.getByRole('button', { name: /Filter chat history/i }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /From SDK/i })).toBeInTheDocument());
    const menu = screen.getByRole('menu', { name: /Filter agents/i });
    expect(menu).toHaveClass('font-sans-flex');
    expect(menu.parentElement).toHaveClass('aui-theme-root');
    expect(menu.className).toContain('bg-card-bg');

    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: /From SDK/i }));
    });

    expect(screen.getByTestId('filter-value')).toHaveTextContent('From SDK:history');
    expect(screen.getByTestId('pending-session')).toHaveTextContent('none');
    expect(screen.getByTestId('runtime-key').textContent).not.toBe(runtimeKeyBeforeFilter);
    expect(screen.getByTestId('history-filter-active-dot')).toBeInTheDocument();
    expect(searchAgents).toHaveBeenCalled();

    const runtimeKeyBeforeClear = screen.getByTestId('runtime-key').textContent;
    fireEvent.click(screen.getByRole('button', { name: /Filter chat history/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'All chats' }));
    expect(screen.getByTestId('filter-value')).toHaveTextContent('all');
    expect(screen.getByTestId('runtime-key').textContent).not.toBe(runtimeKeyBeforeClear);
  });

  it('does not remount when All chats is re-clicked during Try Agent', async () => {
    const server = mockServer();

    function TryAgentControls() {
      const shell = useShellMode();
      return (
        <>
          <button
            type="button"
            onClick={() =>
              shell.selectLibraryAgent({
                isMutable: false,
                agentId: 'helper-id',
                agentName: 'helper',
              })
            }
          >
            Start try agent
          </button>
          <AgentHistoryFilterButton />
        </>
      );
    }

    render(<TryAgentControls />, {
      wrapper: wrap({ agentConfig: { mode: 'AgentLibraryWithComposer' }, server }),
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start try agent' }));
    });
    expect(screen.getByTestId('filter-value')).toHaveTextContent('helper:try-agent');
    const runtimeKeyOnTry = screen.getByTestId('runtime-key').textContent;

    fireEvent.click(screen.getByRole('button', { name: /Filter chat history/i }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'All chats' })).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'All chats' }));
    });
    expect(screen.getByTestId('filter-value')).toHaveTextContent('helper:try-agent');
    expect(screen.getByTestId('runtime-key').textContent).toBe(runtimeKeyOnTry);
  });

  it('hides All chats while a search query is active', async () => {
    const searchAgents = vi.fn(async (req?: { query?: string }) => {
      const q = req?.query?.trim().toLowerCase() ?? '';
      const all = [
        { name: 'From SDK', agentId: 'from-sdk' },
        { name: 'Other', agentId: 'other' },
      ];
      const data = q === '' ? all : all.filter(a => a.name.toLowerCase().includes(q));
      return { data };
    });
    const server = mockServer({ searchAgents });
    render(<AgentHistoryFilterButton />, {
      wrapper: wrap({ agentConfig: { mode: 'AgentLibraryWithComposer' }, server }),
    });

    fireEvent.click(screen.getByRole('button', { name: /Filter chat history/i }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /All chats/i })).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText('Search agents'), { target: { value: 'from' } });

    await waitFor(() => {
      expect(screen.queryByRole('menuitem', { name: /All chats/i })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('menuitem', { name: /From SDK/i })).toBeInTheDocument();
  });

  it('shows an empty banner and keeps list min-height when search matches nothing', async () => {
    const searchAgents = vi.fn(async (req?: { query?: string }) => {
      const q = req?.query?.trim().toLowerCase() ?? '';
      if (q === '') return { data: [{ name: 'From SDK', agentId: 'from-sdk' }] };
      return { data: [] };
    });
    const server = mockServer({ searchAgents });
    render(<AgentHistoryFilterButton />, {
      wrapper: wrap({ agentConfig: { mode: 'AgentLibraryWithComposer' }, server }),
    });

    fireEvent.click(screen.getByRole('button', { name: /Filter chat history/i }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /From SDK/i })).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText('Search agents'), { target: { value: 'jjjjj' } });

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('No agents match "jjjjj".');
    });
    expect(screen.queryByRole('menuitem', { name: /From SDK/i })).not.toBeInTheDocument();
    expect(screen.getByRole('menu', { name: /Filter agents/i }).querySelector('.min-h-48')).not.toBeNull();
  });

  it('pins the selected agent to the top after remount when it is not on the first page', async () => {
    const searchAgents = vi.fn(async () => ({
      data: [
        { name: 'Alpha', agentId: 'alpha' },
        { name: 'Beta', agentId: 'beta' },
      ],
    }));
    const server = mockServer({ searchAgents });

    function SetFilterThenRemount() {
      const shell = useShellMode();
      return (
        <>
          <button
            type="button"
            onClick={() =>
              shell.setHistoryAgentFilter({
                agentId: 'zeta',
                agentName: 'Zeta',
                intent: 'history',
              })
            }
          >
            Set filter
          </button>
          <AgentHistoryFilterButton />
        </>
      );
    }

    render(<SetFilterThenRemount />, {
      wrapper: wrap({ agentConfig: { mode: 'AgentLibraryWithComposer' }, server }),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Set filter' }));
    fireEvent.click(screen.getByRole('button', { name: /Filter chat history/i }));

    await waitFor(() => expect(screen.getByRole('menuitem', { name: /Zeta/i })).toBeInTheDocument());
    const items = screen.getAllByRole('menuitem').map(item => item.textContent ?? '');
    const agentItems = items.filter(text => text !== 'All chats');
    expect(agentItems[0]).toMatch(/Zeta/);
  });

  it('opens a bottom sheet on mobile', async () => {
    const matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
      onchange: null,
    }));
    vi.stubGlobal('matchMedia', matchMedia);

    const server = mockServer();
    render(<AgentHistoryFilterButton />, {
      wrapper: wrap({ agentConfig: { mode: 'AgentLibraryWithComposer' }, server }),
    });

    fireEvent.click(screen.getByRole('button', { name: /Filter chat history/i }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: /Filter agents/i })).toBeInTheDocument();
    });
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /From SDK/i })).toBeInTheDocument());
  });
});
