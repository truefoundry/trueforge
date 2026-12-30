// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionsPage } from '@/atoms/agent-details/SessionsPage.js';
import { SESSION_LIST_POLL_INTERVAL_MS } from '@/atoms/lib/sessionListPoll.js';
import { ToasterProvider } from '@/containers/ToasterContainer.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider } from '@/server/ShellModeContext.js';
import type {
  ListPermissionsResponse,
  PermissionsServer,
  Session,
  SessionAccessGrant,
  SessionAccessServer,
  SessionEventItem,
  SessionListEntry,
} from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { DEFAULT_SESSION_TIME_WINDOW_MS, SESSION_TIME_BUFFER_MS } from '@/utils/sessionShareUrl.js';
import { toDateTimeLocalValue } from '@/utils/sessionTimePresets.js';
import { createMockAgentUIServer } from '../server/mockServer.js';

const namedRow: SessionListEntry = {
  id: 'sess-1',
  title: 'Named session',
  createdAt: '2026-01-01T00:10:00.000Z',
  updatedAt: '2026-01-01T00:12:00.000Z',
  lastActivityAt: '2026-01-01T00:12:00.000Z',
  metrics: { totalTurns: 1, totalCostInUsd: 0, totalDurationMs: 1000 },
  agentName: 'release-notes-writer',
};

const draftRow: SessionListEntry = {
  id: 'sess-draft',
  title: 'Draft session',
  createdAt: '2026-01-01T00:11:00.000Z',
  updatedAt: '2026-01-01T00:11:30.000Z',
  lastActivityAt: '2026-01-01T00:11:30.000Z',
  metrics: { totalTurns: 1, totalCostInUsd: 0, totalDurationMs: 500 },
};

type ListSessionsRequest = {
  agentId?: string;
  createdByMe?: boolean;
  startTimestamp?: string;
  endTimestamp?: string;
};

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
let clipboardWriteText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  clipboardWriteText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: clipboardWriteText },
  });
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
  vi.restoreAllMocks();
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
  if (originalClipboard === undefined) {
    Reflect.deleteProperty(navigator, 'clipboard');
  } else {
    Object.defineProperty(navigator, 'clipboard', originalClipboard);
  }
});

function renderPage({
  listSessions = vi.fn(async (_req?: ListSessionsRequest) => ({ data: [namedRow, draftRow] })),
  listSessionEvents = vi.fn(async () => ({ data: [] as SessionEventItem[] })),
  getSession = vi.fn(async (): Promise<Session> => ({
    id: 'sess-1',
    title: 'Named session',
    isMutable: false,
    createdAt: namedRow.createdAt,
    updatedAt: namedRow.updatedAt,
  })),
  deleteSession,
  permissions,
  sessionAccess,
}: {
  listSessions?: (req?: ListSessionsRequest) => Promise<{ data: SessionListEntry[] }>;
  listSessionEvents?: () => Promise<{ data: SessionEventItem[] }>;
  getSession?: () => Promise<Session>;
  deleteSession?: (req: { sessionId: string }) => Promise<void>;
  permissions?: PermissionsServer;
  sessionAccess?: SessionAccessServer;
} = {}) {
  const server = createMockAgentUIServer({
    getSession,
    searchAgents: vi.fn(async () => ({
      data: [
        {
          agentId: 'agent-1',
          name: 'release-notes-writer',
          agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-5.1' } },
        },
      ],
    })),
    sessions: { getAgent: vi.fn(), getCodeSnippets: vi.fn(), listSessions, listSessionEvents },
    ...(deleteSession == null ? {} : { deleteSession }),
    ...(permissions == null ? {} : { permissions }),
    ...(sessionAccess == null ? {} : { sessionAccess }),
  });
  // These cases cover the snapshot and manual reload path, so live streaming stays off.
  delete server.subscribeToTurn;
  render(
    <SlotsProvider>
      <ToasterProvider>
        <ServerProvider server={server}>
          <ShellModeProvider>
            <SessionsPage />
          </ShellModeProvider>
        </ServerProvider>
      </ToasterProvider>
    </SlotsProvider>,
  );
  return { listSessions, listSessionEvents, getSession, deleteSession };
}

describe('SessionsPage', () => {
  it('lists the current user sessions without agent_id and applies the default time window', async () => {
    const { listSessions } = renderPage();
    expect(await screen.findByRole('heading', { name: 'Agent Sessions' })).toBeInTheDocument();
    expect(await screen.findByText('Named session')).toBeInTheDocument();
    expect(screen.getByText('Draft session')).toBeInTheDocument();
    expect(screen.queryByText('Draft')).not.toBeInTheDocument();
    expect(listSessions).toHaveBeenCalledWith(
      expect.objectContaining({
        order: 'desc',
        limit: 20,
        startTimestamp: expect.any(String),
        endTimestamp: expect.any(String),
      }),
    );
    const request = vi.mocked(listSessions).mock.calls[0]?.[0];
    expect(request).toEqual(
      expect.objectContaining({
        startTimestamp: expect.any(String),
        endTimestamp: expect.any(String),
      }),
    );
    expect(request?.agentId).toBeUndefined();
    expect(request?.createdByMe).toBe(true);
    expect(screen.getByRole('button', { name: 'Show sessions' })).toHaveTextContent('My sessions');
    expect(request?.startTimestamp).toBeDefined();
    expect(request?.endTimestamp).toBeDefined();
    if (request?.startTimestamp == null || request.endTimestamp == null) {
      throw new Error('expected listSessions time bounds');
    }
    expect(Date.parse(request.endTimestamp) - Date.parse(request.startTimestamp)).toBe(DEFAULT_SESSION_TIME_WINDOW_MS);
    expect(window.location.search).toContain('view=sessions');
    expect(screen.getByRole('button', { name: 'Last 30 days' })).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: 'Resize session list' })).toHaveClass('w-0');
  });

  it('lists all sessions when createdByMe is false and switches back to My sessions', async () => {
    window.history.replaceState(null, '', '/?view=sessions&createdByMe=false');
    const { listSessions } = renderPage();
    expect(await screen.findByText('Named session')).toBeInTheDocument();
    expect(listSessions).toHaveBeenCalledWith(expect.not.objectContaining({ createdByMe: true }));

    fireEvent.click(screen.getByRole('button', { name: 'Show sessions' }));
    fireEvent.click(screen.getByRole('option', { name: 'My sessions' }));
    await waitFor(() => {
      expect(listSessions).toHaveBeenLastCalledWith(expect.objectContaining({ createdByMe: true }));
    });
    expect(window.location.search).not.toContain('createdByMe');

    fireEvent.click(screen.getByRole('button', { name: 'Show sessions' }));
    fireEvent.click(screen.getByRole('option', { name: 'All sessions' }));
    expect(window.location.search).toContain('createdByMe=false');
    expect(screen.getByRole('button', { name: 'Show sessions' })).toHaveTextContent('All sessions');
  });

  it('labels sessions created by a schedule run', async () => {
    const scheduledRow = { ...namedRow, id: 'sess-scheduled', scheduleId: 'sched-1' };
    renderPage({ listSessions: vi.fn(async () => ({ data: [scheduledRow] })) });

    const indicator = await screen.findByLabelText('Scheduled run');
    fireEvent.mouseEnter(indicator);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Scheduled Run');
  });

  it('shows a single empty screen when there are no sessions', async () => {
    renderPage({ listSessions: vi.fn(async () => ({ data: [] })) });
    expect(await screen.findByRole('heading', { name: 'Agent Sessions' })).toBeInTheDocument();
    expect(await screen.findByText('No Sessions Found')).toBeInTheDocument();
    expect(screen.getByText('There are no sessions available at the moment.')).toBeInTheDocument();
    expect(screen.queryByText('Select a session to view details')).not.toBeInTheDocument();
    expect(screen.queryByRole('separator', { name: 'Resize session list' })).not.toBeInTheDocument();
  });

  it('keeps the recent-sessions action when a timestamp-pinned range is empty', async () => {
    const now = Date.parse('2026-01-31T00:10:00.000Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const createdAtMs = Date.parse(namedRow.createdAt);
    window.history.replaceState(
      null,
      '',
      `/?view=sessions&s_sts=${String(createdAtMs - SESSION_TIME_BUFFER_MS)}&s_ets=${String(createdAtMs + SESSION_TIME_BUFFER_MS)}`,
    );
    const listSessions = vi.fn(async () => ({ data: [] as SessionListEntry[] }));
    renderPage({ listSessions });

    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'Loading sessions' })).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Load recent sessions' }));

    await waitFor(() => {
      expect(listSessions).toHaveBeenLastCalledWith(
        expect.objectContaining({
          startTimestamp: new Date(now - DEFAULT_SESSION_TIME_WINDOW_MS).toISOString(),
          endTimestamp: new Date(now).toISOString(),
        }),
      );
    });
  });

  it('keeps session detail visible when the list is empty but a sessionId is selected', async () => {
    window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1');
    const getSession = vi.fn(async (): Promise<Session> => ({
      id: 'sess-1',
      title: 'Pinned session',
      isMutable: false,
      createdAt: namedRow.createdAt,
      updatedAt: namedRow.updatedAt,
    }));
    renderPage({
      listSessions: vi.fn(async () => ({ data: [] })),
      getSession,
    });

    expect(await screen.findByText('Pinned session')).toBeInTheDocument();
    expect(screen.queryByText('No Sessions Found')).not.toBeInTheDocument();
    expect(getSession).toHaveBeenCalledWith({ sessionId: 'sess-1' });
  });

  it('renders session metadata tags in detail header when session has metadata', async () => {
    window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1');
    const getSession = vi.fn(async (): Promise<Session> => ({
      id: 'sess-1',
      title: 'Session with metadata',
      isMutable: false,
      createdAt: namedRow.createdAt,
      updatedAt: namedRow.updatedAt,
      metadata: { env: 'production', cluster: 'us-west-2' },
    }));
    renderPage({
      listSessions: vi.fn(async () => ({ data: [] })),
      getSession,
    });

    expect(await screen.findByText('env')).toBeInTheDocument();
    expect(screen.getByText('production')).toBeInTheDocument();
    expect(screen.getByText('cluster')).toBeInTheDocument();
    expect(screen.getByText('us-west-2')).toBeInTheDocument();
  });

  it('shows a full-pane Unable to load session when a non-share detail load is forbidden', async () => {
    window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1');
    const forbidden = Object.assign(new Error('Only the session creator can access this session'), {
      statusCode: 403,
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPage({
      listSessions: vi.fn(async () => ({ data: [namedRow] })),
      listSessionEvents: vi.fn(async () => {
        throw forbidden;
      }),
      getSession: vi.fn(async () => {
        throw forbidden;
      }),
    });

    expect(await screen.findByRole('heading', { name: 'Unable to load session' })).toBeInTheDocument();
    expect(screen.getByText('Only the session creator can access this session')).toBeInTheDocument();
    expect(window.location.search).toContain('sessionId=sess-1');
  });

  it('keeps the loaded session visible when a background reload of its detail fails', async () => {
    window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1');
    let detailCalls = 0;
    const getSession = vi.fn(async (): Promise<Session> => {
      detailCalls += 1;
      if (detailCalls > 1) throw new Error('network down');
      return {
        id: 'sess-1',
        title: 'Named session',
        isMutable: false,
        createdAt: namedRow.createdAt,
        updatedAt: namedRow.updatedAt,
      };
    });
    renderPage({ listSessions: vi.fn(async () => ({ data: [namedRow] })), getSession });

    await screen.findByRole('heading', { name: 'Named session' });
    fireEvent.click(await screen.findByRole('button', { name: 'Reload sessions' }));
    await waitFor(() => expect(getSession).toHaveBeenCalledTimes(2));
    await act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));

    expect(screen.queryByRole('heading', { name: 'Unable to load session' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Named session' })).toBeInTheDocument();
  });

  it('copies the no-router shared-session query URL for the selected session', async () => {
    window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1&agentId=agent-1&s_tw=30');
    renderPage({
      sessionAccess: {
        listAccess: vi.fn(async (): Promise<SessionAccessGrant[]> => [
          {
            subjectType: 'tenant',
            subjectId: 'acme',
            displayName: null,
            email: null,
            createdAt: '2026-01-01T00:00:00Z',
          },
        ]),
        grantAccess: vi.fn(async () => []),
        revokeAccess: vi.fn(async () => undefined),
        searchUsers: vi.fn(async () => ({ data: [] })),
      },
      getSession: vi.fn(async (): Promise<Session> => ({
        id: 'sess-1',
        title: 'Named session',
        isMutable: false,
        createdAt: namedRow.createdAt,
        updatedAt: namedRow.updatedAt,
      })),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(await screen.findByText('Change permissions')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }));

    await waitFor(() => {
      expect(clipboardWriteText).toHaveBeenCalledOnce();
    });
    const copied = new URL(String(clipboardWriteText.mock.calls[0]?.[0]));
    expect(copied.pathname).toBe('/');
    expect(copied.searchParams.get('view')).toBe('shared-session');
    expect(copied.searchParams.get('sessionId')).toBe('sess-1');
    expect(copied.searchParams.get('agentId')).toBeNull();
    expect(copied.searchParams.get('s_tw')).toBeNull();
  });

  it('shows the custom range picker only after Custom Time Range is clicked', async () => {
    renderPage();
    const timeButton = await screen.findByRole('button', { name: 'Last 30 days' });
    fireEvent.click(timeButton);
    expect(screen.getByRole('option', { name: 'Custom Time Range' })).toBeInTheDocument();
    expect(screen.queryByText('Select Time Range')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('option', { name: 'Custom Time Range' }));
    expect(screen.getByText('Select Time Range')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();
  });

  it('does not apply a custom range inverted by the 70-day clamp', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-08-31T12:00:00.000Z'));
    const listSessions = vi.fn(async () => ({ data: [namedRow, draftRow] }));
    renderPage({ listSessions });
    fireEvent.click(await screen.findByRole('button', { name: 'Last 30 days' }));
    fireEvent.click(screen.getByRole('option', { name: 'Custom Time Range' }));
    fireEvent.change(screen.getByLabelText('From'), {
      target: { value: toDateTimeLocalValue(Date.parse('2026-05-01T00:00:00.000Z')) },
    });
    fireEvent.change(screen.getByLabelText('To'), {
      target: { value: toDateTimeLocalValue(Date.parse('2026-05-02T00:00:00.000Z')) },
    });
    const requestsBeforeApply = listSessions.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(listSessions).toHaveBeenCalledTimes(requestsBeforeApply);
    expect(screen.getByText('Select Time Range')).toBeInTheDocument();
  });

  it('writes a pinned time window when a session is opened and does not require the row to be scrolled into view', async () => {
    const { listSessions } = renderPage();
    const mockedListSessions = vi.mocked(listSessions);
    const row = await screen.findByText('Named session');
    const initialListRequest = mockedListSessions.mock.calls[0]?.[0];
    fireEvent.click(row.closest('button') ?? row);
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get('sessionId')).toBe('sess-1');
      expect(params.get('view')).toBe('sessions');
      expect(params.get('s_tw')).toBeNull();
      const createdAtMs = Date.parse(namedRow.createdAt);
      expect(params.get('s_sts')).toBe(String(createdAtMs - SESSION_TIME_BUFFER_MS));
      expect(params.get('s_ets')).toBe(String(createdAtMs + SESSION_TIME_BUFFER_MS));
    });
    // Pinning makes refresh/deep-link boot find the selected row, but must not
    // replace the active list filter during this mounted interaction.
    expect(mockedListSessions.mock.calls.every(([request]) => request === initialListRequest)).toBe(true);
    const resizer = screen.getByRole('separator', { name: 'Resize session list' });
    expect(resizer).toHaveClass('w-0');
    expect(resizer.querySelector('.w-px')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Named session' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load recent sessions' })).not.toBeInTheDocument();
  });

  it('loads the recent 30-day window from a timestamp-pinned session and clears its selection', async () => {
    const now = Date.parse('2026-01-31T00:10:00.000Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const createdAtMs = Date.parse(namedRow.createdAt);
    window.history.replaceState(
      null,
      '',
      `/?view=sessions&sessionId=sess-1&s_sts=${String(createdAtMs - SESSION_TIME_BUFFER_MS)}&s_ets=${String(createdAtMs + SESSION_TIME_BUFFER_MS)}`,
    );
    const { listSessions } = renderPage();

    const loadRecentButton = await screen.findByRole('button', { name: 'Load recent sessions' });
    expect(loadRecentButton.closest('aside')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close session details' }));
    expect(screen.getByRole('button', { name: 'Load recent sessions' })).toBeInTheDocument();
    fireEvent.click(loadRecentButton);

    await waitFor(() => {
      expect(listSessions).toHaveBeenLastCalledWith(
        expect.objectContaining({
          startTimestamp: new Date(now - DEFAULT_SESSION_TIME_WINDOW_MS).toISOString(),
          endTimestamp: new Date(now).toISOString(),
        }),
      );
    });
    const params = new URLSearchParams(window.location.search);
    expect(params.get('sessionId')).toBeNull();
    expect(params.get('s_tw')).toBe(String(DEFAULT_SESSION_TIME_WINDOW_MS));
    expect(params.get('s_sts')).toBeNull();
    expect(params.get('s_ets')).toBeNull();
    expect(screen.getByText('Select a session to view details')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load recent sessions' })).not.toBeInTheDocument();
  });

  it('keeps the recent-sessions action while the narrow list range remains active', async () => {
    const createdAtMs = Date.parse(namedRow.createdAt);
    window.history.replaceState(
      null,
      '',
      `/?view=sessions&sessionId=sess-1&s_sts=${String(createdAtMs - SESSION_TIME_BUFFER_MS)}&s_ets=${String(createdAtMs + SESSION_TIME_BUFFER_MS)}`,
    );
    renderPage();

    expect(await screen.findByRole('button', { name: 'Load recent sessions' })).toBeInTheDocument();
    const row = await screen.findByText('Draft session');
    fireEvent.click(row.closest('button') ?? row);

    expect(screen.getByRole('button', { name: 'Load recent sessions' })).toBeInTheDocument();
  });

  it('polls the list only while a row has a live turn', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const running: SessionListEntry = {
        ...namedRow,
        lastTurnDetails: { id: 'turn-1', state: { status: 'running' } },
      };
      const listSessions = vi
        .fn()
        .mockResolvedValueOnce({ data: [running, draftRow] })
        .mockResolvedValue({ data: [namedRow, draftRow] });
      renderPage({ listSessions });

      await screen.findByText('Named session');
      expect(listSessions).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(SESSION_LIST_POLL_INTERVAL_MS);
      await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(2));

      await vi.advanceTimersByTimeAsync(SESSION_LIST_POLL_INTERVAL_MS * 2);
      expect(listSessions).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('deletes only after the confirmation dialog is accepted', async () => {
    let rows = [namedRow, draftRow];
    const deleteSession = vi.fn(async ({ sessionId }: { sessionId: string }) => {
      rows = rows.filter(row => row.id !== sessionId);
    });
    renderPage({ deleteSession, listSessions: vi.fn(async () => ({ data: rows })) });

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Named session' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

    expect(screen.getByRole('dialog', { name: 'Delete session' })).toBeInTheDocument();
    expect(deleteSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete session' })).not.toBeInTheDocument();
    expect(deleteSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Named session' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(deleteSession).toHaveBeenCalledWith({ sessionId: 'sess-1' });
      expect(screen.queryByText('Named session')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Draft session')).toBeInTheDocument();
  });

  it('disables Share without session MANAGE permission', async () => {
    window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1&s_tw=30');
    renderPage({
      permissions: {
        listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
          data: { type: 'session', permissions: { 'sess-1': [], 'sess-draft': ['MANAGE'] } },
        })),
      },
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Share' })).toBeDisabled();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(screen.queryByText('Change permissions')).not.toBeInTheDocument();
  });

  it('disables Delete without session DELETE permission', async () => {
    const deleteSession = vi.fn(async () => undefined);
    renderPage({
      deleteSession,
      permissions: {
        listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
          data: { type: 'session', permissions: { 'sess-1': [], 'sess-draft': ['DELETE'] } },
        })),
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Named session' }));
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
    });
    expect(deleteSession).not.toHaveBeenCalled();
  });

  it('renders the reload button before the agent filter and refetches latest data on click', async () => {
    let now = Date.parse('2026-01-01T12:00:00.000Z');
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const listSessions = vi.fn(async (_req?: ListSessionsRequest) => ({ data: [namedRow] }));
    renderPage({ listSessions });

    const reloadButton = await screen.findByRole('button', { name: 'Reload sessions' });
    expect(reloadButton).toBeInTheDocument();
    expect(listSessions).toHaveBeenCalledTimes(1);

    // Advance time and click reload
    now = Date.parse('2026-01-01T13:00:00.000Z');
    fireEvent.click(reloadButton);

    await waitFor(() => {
      expect(listSessions).toHaveBeenCalledTimes(2);
      expect(listSessions).toHaveBeenLastCalledWith(
        expect.objectContaining({
          startTimestamp: new Date(now - DEFAULT_SESSION_TIME_WINDOW_MS).toISOString(),
          endTimestamp: new Date(now).toISOString(),
        }),
      );
    });

    nowSpy.mockRestore();
  });

  it('refetches both session list and selected session detail on reload', async () => {
    window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1');
    const listSessions = vi.fn(async () => ({ data: [namedRow] }));
    const listSessionEvents = vi.fn(async () => ({ data: [] as SessionEventItem[] }));
    const getSession = vi.fn(async (): Promise<Session> => ({
      id: 'sess-1',
      title: 'Named session',
      isMutable: false,
      createdAt: namedRow.createdAt,
      updatedAt: namedRow.updatedAt,
    }));

    renderPage({ listSessions, listSessionEvents, getSession });

    const reloadButton = await screen.findByRole('button', { name: 'Reload sessions' });
    await screen.findByRole('heading', { name: 'Named session' });

    expect(listSessions).toHaveBeenCalledTimes(1);
    expect(getSession).toHaveBeenCalledTimes(1);

    fireEvent.click(reloadButton);

    await waitFor(() => {
      expect(listSessions).toHaveBeenCalledTimes(2);
      expect(getSession).toHaveBeenCalledTimes(2);
    });
  });

  it('refetches session detail and events from the detail header reload', async () => {
    window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1');
    const runningRow: SessionListEntry = {
      ...namedRow,
      lastTurnDetails: { id: 'turn-running', state: { status: 'running' } },
    };
    const runningEvents: SessionEventItem[] = [
      {
        turnId: 'turn-running',
        event: {
          type: 'turn.created',
          id: 'c-running',
          turnId: 'turn-running',
          previousTurnId: null,
          input: [{ type: 'user.message', content: 'in flight' }],
          state: { status: 'running' },
          createdAt: '2026-01-01T00:00:00.000Z',
          threadId: null,
        },
      },
      {
        turnId: 'turn-running',
        event: {
          type: 'model.message',
          id: 'm1',
          threadId: 'main',
          content: 'partial assistant text',
          createdAt: '2026-01-01T00:00:01.000Z',
        },
      },
    ];
    const listSessions = vi.fn(async () => ({ data: [runningRow] }));
    const listSessionEvents = vi.fn(async () => ({ data: runningEvents }));
    const getSession = vi.fn(async (): Promise<Session> => ({
      id: 'sess-1',
      title: 'Named session',
      isMutable: false,
      createdAt: namedRow.createdAt,
      updatedAt: namedRow.updatedAt,
      lastTurnDetails: { id: 'turn-running', state: { status: 'running' } },
    }));

    renderPage({
      listSessions,
      listSessionEvents,
      getSession,
    });

    await screen.findByRole('heading', { name: 'Named session' });
    expect(await screen.findByText('Turn is still in running, all events might not be visible')).toBeInTheDocument();

    expect(listSessions).toHaveBeenCalledTimes(1);
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(listSessionEvents).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Reload session' }));

    await waitFor(() => {
      expect(getSession).toHaveBeenCalledTimes(2);
      expect(listSessionEvents).toHaveBeenCalledTimes(2);
    });
    expect(listSessions).toHaveBeenCalledTimes(1);
  });
  describe('running-turn reload keeps the timeline', () => {
    const runningRow: SessionListEntry = {
      ...namedRow,
      lastTurnDetails: { id: 'turn-running', state: { status: 'running' } },
    };
    const eventsWithText = (text: string): SessionEventItem[] => [
      {
        turnId: 'turn-running',
        event: {
          type: 'turn.created',
          id: 'c-running',
          turnId: 'turn-running',
          previousTurnId: null,
          input: [{ type: 'user.message', content: text }],
          state: { status: 'running' },
          createdAt: '2026-01-01T00:00:00.000Z',
          threadId: null,
        },
      },
    ];
    const runningSession = (updatedAt: string): Session => ({
      id: 'sess-1',
      title: 'Named session',
      isMutable: false,
      createdAt: namedRow.createdAt,
      updatedAt,
      lastTurnDetails: { id: 'turn-running', state: { status: 'running' } },
    });

    it('keeps the last timeline when the reload events request fails', async () => {
      window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1');
      const getSession = vi
        .fn<() => Promise<Session>>()
        .mockResolvedValueOnce(runningSession('2026-01-01T00:12:00.000Z'))
        .mockResolvedValue(runningSession('2026-01-01T00:13:00.000Z'));
      const listSessionEvents = vi
        .fn<() => Promise<{ data: SessionEventItem[] }>>()
        .mockResolvedValueOnce({ data: eventsWithText('first load') })
        .mockRejectedValue(new Error('events down'));
      const listSessions = vi.fn(async () => ({ data: [runningRow] }));

      renderPage({ listSessions, listSessionEvents, getSession });
      expect(await screen.findByText('first load')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Reload session' }));

      await waitFor(() => {
        expect(listSessionEvents).toHaveBeenCalledTimes(2);
      });
      expect(screen.queryByText('Unable to load session')).not.toBeInTheDocument();
      expect(screen.getByText('first load')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reload session' })).toBeInTheDocument();
    });

    it('does not show the previous server events after a server swap', async () => {
      window.history.replaceState(null, '', '/?view=sessions&sessionId=sess-1');
      const buildServer = ({ text, pending }: { text: string; pending: boolean }) =>
        createMockAgentUIServer({
          getSession: vi.fn(async () => runningSession('2026-01-01T00:12:00.000Z')),
          searchAgents: vi.fn(async () => ({ data: [] })),
          sessions: {
            getAgent: vi.fn(),
            getCodeSnippets: vi.fn(),
            listSessions: vi.fn(async () => ({ data: [runningRow] })),
            listSessionEvents: vi.fn(() =>
              pending
                ? new Promise<{ data: SessionEventItem[] }>(() => {})
                : Promise.resolve({ data: eventsWithText(text) }),
            ),
          },
        });
      const ui = (server: ReturnType<typeof buildServer>) => (
        <SlotsProvider>
          <ToasterProvider>
            <ServerProvider server={server}>
              <ShellModeProvider>
                <SessionsPage />
              </ShellModeProvider>
            </ServerProvider>
          </ToasterProvider>
        </SlotsProvider>
      );

      const { rerender } = render(ui(buildServer({ text: 'server one events', pending: false })));
      expect(await screen.findByText('server one events')).toBeInTheDocument();

      const newServer = buildServer({ text: 'unused', pending: true });
      const newServerListEvents = newServer.sessions?.listSessionEvents;
      rerender(ui(newServer));

      // The new server's events request is in flight; the old server's timeline must already be gone.
      await waitFor(() => {
        expect(newServerListEvents).toHaveBeenCalled();
      });
      expect(screen.queryByText('server one events')).not.toBeInTheDocument();
    });
  });
});
