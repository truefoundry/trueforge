// @vitest-environment jsdom
import { useExternalStoreRuntime, type ThreadMessageLike } from '@assistant-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createMockAgentSessionsServer,
  createMockAgentUIServer,
  createMockScheduleServer,
} from '../server/mockServer.js';

/** Thread list driven by the test: a local draft plus one remote session row. */
const threadState = {
  threadId: 'thread-draft',
  setThreadId: (_id: string) => {},
};

vi.mock('@truefoundry/trueforge-assistant-ui-runtime', async importOriginal => ({
  ...(await importOriginal<typeof import('@truefoundry/trueforge-assistant-ui-runtime')>()),
  trueForgeAttachmentAdapter: {},
  useTrueForgeAgentRuntime: () => {
    const [threadId, setThreadId] = useState(threadState.threadId);
    threadState.setThreadId = setThreadId;
    return useExternalStoreRuntime<ThreadMessageLike>({
      messages: [],
      isRunning: false,
      convertMessage: (message: ThreadMessageLike) => message,
      onNew: async () => {},
      adapters: {
        threadList: {
          threadId,
          threads: [
            { status: 'regular', id: 'thread-draft', title: 'New Chat' },
            { status: 'regular', id: 'thread-2', remoteId: 'session-2', title: 'Second' },
          ],
          onSwitchToThread: async id => {
            setThreadId(id);
          },
        },
      },
    });
  },
  useTrueForgeCancel: () => vi.fn(),
  useTrueForgeToolResponses: () => ({ pending: [] }),
  useTrueForgeApprovals: () => ({ pending: [] }),
  useTrueForgeRespondToToolApproval: () => vi.fn(),
  useTrueForgeMcpAuth: () => ({ pending: [], connect: vi.fn(), continue: vi.fn() }),
  useTrueForgeHistoryPagination: () => ({
    isLoadingMore: false,
    hasMore: false,
    loadMore: vi.fn(),
  }),
  useTrueForgeAgentSpec: () => ({
    agentSpec: { model: { type: 'fixed', name: 'openai-main/gpt-4.1' } },
  }),
  useTrueForgeFlushAgentSpec: () => async () => {},
  useTrueForgeAdoptAgentSpec: () => vi.fn(),
  useTrueForgeUpdateAgentSpec: () => vi.fn(),
}));

import { SessionsPage } from '@/atoms/agent-details/SessionsPage.js';
import { CompactLayoutProvider } from '@/atoms/lib/CompactLayoutContext.js';
import { SessionsBrowserButton } from '@/atoms/SessionsBrowserButton.js';
import type { ThreadListRowProps } from '@/atoms/ThreadListRow.js';
import { ThreadListContainer } from '@/containers/ThreadListContainer.js';
import { TrueForgeUI } from '@/containers/TrueForgeUI.js';
import { useShellMode } from '@/server/ShellModeContext.js';
import { DEFAULT_SESSION_TIME_WINDOW_MS } from '@/utils/sessionShareUrl.js';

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

beforeAll(() => {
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

function ThreadListRowOverride({ title, onSelect }: ThreadListRowProps) {
  return (
    <button type="button" onClick={onSelect}>
      {title}
    </button>
  );
}

/** Exposes shell state so boot behaviour is observable from the DOM. */
function ShellProbe() {
  const shell = useShellMode();
  const mode = shell.mode;
  return (
    <>
      <div data-testid="pending">{shell.pendingSessionId ?? 'none'}</div>
      <div data-testid="shared-session">{shell.sharedSessionId ?? 'none'}</div>
      <div data-testid="binding">
        {mode.status === 'idle' ? 'idle' : `${mode.isMutable ? 'mutable' : 'immutable'}:${mode.agentName ?? '-'}`}
      </div>
    </>
  );
}

function ThreadListHost() {
  return (
    <CompactLayoutProvider>
      <ThreadListContainer />
    </CompactLayoutProvider>
  );
}

function SessionsSurface() {
  const shell = useShellMode();
  return shell.sessionsOpen ? <SessionsPage /> : <ShellProbe />;
}

function renderApp() {
  return render(
    <TrueForgeUI
      server={createMockAgentUIServer({
        getSession: async ({ sessionId }) => ({
          id: sessionId,
          title: 'Session',
          isMutable: true,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        }),
      })}
      agentConfig={{ mode: 'AgentLibraryWithComposer' }}
      withRouter
      layout={() => <ShellProbe />}
      overrides={{ ThreadListRow: ThreadListRowOverride }}
    />,
  );
}

describe('withRouter end to end', () => {
  it('opens /sessions/share/:id as shared-session detail', async () => {
    window.history.replaceState(null, '', '/sessions/share/session-2');
    render(
      <TrueForgeUI
        server={createMockAgentUIServer({ sessions: createMockAgentSessionsServer() })}
        agentConfig={{ mode: 'AgentLibraryWithComposer' }}
        withRouter
        layout={() => <ShellProbe />}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('shared-session')).toHaveTextContent('session-2');
    });
    expect(screen.getByTestId('pending')).toHaveTextContent('none');
    expect(window.location.pathname).toBe('/sessions/share/session-2');
  });

  it('renders shared-session detail without the list, resizer, or filters', async () => {
    window.history.replaceState(null, '', '/sessions/share/session-2');
    const listSessions = vi.fn(async () => ({ data: [] }));
    render(
      <TrueForgeUI
        server={createMockAgentUIServer({
          getSession: async () => ({
            id: 'session-2',
            title: 'Shared session',
            isMutable: false,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          }),
          sessions: createMockAgentSessionsServer({
            listSessions,
            listSessionEvents: async () => ({ data: [] }),
          }),
        })}
        agentConfig={{ mode: 'AgentLibraryWithComposer' }}
        withRouter
        layout={() => <SessionsSurface />}
        overrides={{
          AgentSessionTimelineContainer: ({ contentMaxWidth }) => (
            <div data-testid="shared-session-timeline">{contentMaxWidth}</div>
          ),
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Shared session' })).toBeInTheDocument();
    expect(screen.queryByRole('separator', { name: 'Resize session list' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Last 30 days' })).not.toBeInTheDocument();
    expect(await screen.findByTestId('shared-session-timeline')).toHaveTextContent('60rem');
    expect(listSessions).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close session details' }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/sessions');
    });
    expect(await screen.findByRole('button', { name: 'Last 30 days' })).toBeInTheDocument();
    expect(listSessions).toHaveBeenCalled();
  });

  it('keeps the shared session URL and shows Unable to load session when forbidden', async () => {
    window.history.replaceState(null, '', '/sessions/share/session-forbidden');
    const forbidden = Object.assign(new Error('Only the session creator can access this session'), {
      statusCode: 403,
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <TrueForgeUI
        server={createMockAgentUIServer({
          getSession: async () => {
            throw forbidden;
          },
          sessions: createMockAgentSessionsServer({
            listSessions: async () => ({ data: [] }),
            listSessionEvents: async () => {
              throw forbidden;
            },
          }),
        })}
        agentConfig={{ mode: 'AgentLibraryWithComposer' }}
        withRouter
        layout={() => <SessionsSurface />}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Unable to load session' })).toBeInTheDocument();
    expect(screen.getByText('Only the session creator can access this session')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/sessions/share/session-forbidden');
    expect(screen.queryByRole('button', { name: 'Last 30 days' })).not.toBeInTheDocument();
  });

  it('applies a /sessions/:id deep link on boot', async () => {
    window.history.replaceState(null, '', '/sessions/session-2');
    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('pending')).toHaveTextContent('session-2');
    });
    expect(window.location.pathname).toBe('/sessions/session-2');
  });

  // A URL carries only an id, so the session's own identity must decide the
  // chrome; assuming "mutable draft" turns an agent chat into a blank one.
  it('binds a deep-linked agent session to that agent', async () => {
    window.history.replaceState(null, '', '/sessions/session-agent');
    render(
      <TrueForgeUI
        server={createMockAgentUIServer({
          getSession: async () => ({
            id: 'session-agent',
            title: 'Agent chat',
            agentName: 'my-agent',
            isMutable: false,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          }),
        })}
        agentConfig={{ mode: 'AgentLibraryWithComposer' }}
        withRouter
        layout={() => <ShellProbe />}
        overrides={{ ThreadListRow: ThreadListRowOverride }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('binding')).toHaveTextContent('immutable:my-agent');
    });
    expect(screen.getByTestId('pending')).toHaveTextContent('session-agent');
    expect(window.location.pathname).toBe('/sessions/session-agent');
  });

  it('pushes /sessions/:id when a history row is picked', async () => {
    render(
      <TrueForgeUI
        server={createMockAgentUIServer({})}
        agentConfig={{ mode: 'AgentLibraryWithComposer' }}
        withRouter
        layout={() => (
          <>
            <ShellProbe />
            <ThreadListHost />
          </>
        )}
        overrides={{ ThreadListRow: ThreadListRowOverride }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Second' })).toBeInTheDocument();
    });
    expect(window.location.pathname).toBe('/');

    fireEvent.click(screen.getByRole('button', { name: 'Second' }));

    await waitFor(() => {
      expect(window.location.pathname).toBe('/sessions/session-2');
    });
  });

  it('keeps the latest share query when opening Sessions from an agent route', async () => {
    window.history.replaceState(null, '', '/library/agent-1?agentId=agent-1&sessionId=stale&s_sts=1&s_ets=2');
    render(
      <TrueForgeUI
        server={createMockAgentUIServer({ sessions: createMockAgentSessionsServer() })}
        agentConfig={{ mode: 'AgentLibraryWithComposer' }}
        withRouter
        layout={() => <SessionsBrowserButton />}
      />,
    );

    fireEvent.click(await screen.findByRole('link', { name: 'Sessions' }));

    await waitFor(() => {
      expect(window.location.pathname).toBe('/sessions');
      const params = new URL(window.location.href).searchParams;
      expect(params.get('view')).toBe('sessions');
      expect(params.get('sessionId')).toBeNull();
      expect(params.get('agentId')).toBeNull();
      expect(params.get('s_tw')).toBe(String(DEFAULT_SESSION_TIME_WINDOW_MS));
      expect(params.get('s_sts')).toBeNull();
      expect(params.get('s_ets')).toBeNull();
    });
  });

  it('drops a leftover All sessions filter when opening Sessions without a router', async () => {
    window.history.replaceState(null, '', '/?createdByMe=false');
    render(
      <TrueForgeUI
        server={createMockAgentUIServer({ sessions: createMockAgentSessionsServer() })}
        agentConfig={{ mode: 'AgentLibraryWithComposer' }}
        layout={() => <SessionsBrowserButton />}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Sessions' }));

    await waitFor(() => {
      const params = new URL(window.location.href).searchParams;
      expect(params.get('view')).toBe('sessions');
      expect(params.get('createdByMe')).toBeNull();
    });
  });

  it('shows a desktop-only notice for restricted routes on mobile without redirecting', async () => {
    await withMobileViewport(async () => {
      for (const path of ['/sessions', '/schedules', '/build-agent', '/sessions/share/session-2'] as const) {
        window.history.replaceState(null, '', path);
        const view = render(
          <TrueForgeUI
            server={createMockAgentUIServer({
              sessions: createMockAgentSessionsServer(),
              schedules: createMockScheduleServer(),
            })}
            agentConfig={{ mode: 'AgentLibraryWithComposer' }}
            withRouter
            layout="sidebar"
          />,
        );

        expect(await screen.findByRole('heading', { name: 'Best viewed on desktop' })).toBeInTheDocument();
        expect(window.location.pathname).toBe(path);
        expect(screen.queryByRole('heading', { name: 'Agent Sessions' })).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Agent Schedules' })).not.toBeInTheDocument();
        expect(screen.queryByRole('dialog', { name: 'Agent Config' })).not.toBeInTheDocument();
        view.unmount();
      }
    });
  });

  it('still opens /sessions/:id as a chat on mobile', async () => {
    await withMobileViewport(async () => {
      window.history.replaceState(null, '', '/sessions/session-2');
      render(
        <TrueForgeUI
          server={createMockAgentUIServer({
            getSession: async ({ sessionId }) => ({
              id: sessionId,
              title: 'Session',
              isMutable: true,
              createdAt: '2026-01-01T00:00:00Z',
              updatedAt: '2026-01-01T00:00:00Z',
            }),
          })}
          agentConfig={{ mode: 'AgentLibraryWithComposer' }}
          withRouter
          layout={() => <ShellProbe />}
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId('pending')).toHaveTextContent('session-2');
      });
      expect(window.location.pathname).toBe('/sessions/session-2');
      expect(screen.queryByRole('heading', { name: 'Best viewed on desktop' })).not.toBeInTheDocument();
    });
  });

  it('keeps desktop sessions and schedules surfaces available above the mobile breakpoint', async () => {
    window.history.replaceState(null, '', '/sessions');
    render(
      <TrueForgeUI
        server={createMockAgentUIServer({ sessions: createMockAgentSessionsServer() })}
        agentConfig={{ mode: 'AgentLibraryWithComposer' }}
        withRouter
        layout="sidebar"
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Agent Sessions' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Best viewed on desktop' })).not.toBeInTheDocument();
  });
});
