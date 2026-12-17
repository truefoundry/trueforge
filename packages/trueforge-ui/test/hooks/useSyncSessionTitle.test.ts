// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const useAuiState = vi.fn();
const itemState = { title: undefined as string | undefined };
const generateTitle = vi.fn(async () => undefined);
const getState = vi.fn(() => itemState);
const item = vi.fn((_options: { id: string }) => ({ generateTitle, getState }));
const fetchSessionDetail = vi.fn(async (_options?: unknown): Promise<{ title?: string } | undefined> => undefined);
const reload = vi.fn(async () => undefined);
const invalidateSessionLists = vi.fn(async (_queryClient?: unknown) => undefined);
const mockServer = { getSession: vi.fn() };
const mockQueryClient = {};

vi.mock('@/assistant-ui.js', () => ({
  useAui: () => ({
    threads: () => ({ item, reload }),
  }),
  useAuiState: (selector: (state: unknown) => unknown) => useAuiState(selector),
}));

vi.mock('@/server/ServerContext.js', () => ({
  useOptionalServer: () => mockServer,
}));

vi.mock('@/server/queryClient.js', () => ({
  useServerQueryClient: () => mockQueryClient,
}));

vi.mock('@/server/sessionQueries.js', () => ({
  // Called after module init, so these close over the vi.fn bindings safely.
  fetchSessionDetail: (options: unknown) => fetchSessionDetail(options),
  invalidateSessionLists: (queryClient: unknown) => invalidateSessionLists(queryClient),
}));

import { useSyncSessionTitle } from '@/hooks/useSyncSessionTitle.js';

const POLL_INTERVAL_MS = 3_000;
const MAX_ATTEMPTS = 20;

type Row = {
  id: string;
  remoteId: string | undefined;
  title: string | undefined;
  status: 'new' | 'regular';
  lastMessageAt?: Date;
};

function mockThreadItems(rows: Row[], newThreadId: string | null = null) {
  useAuiState.mockImplementation((selector: (state: unknown) => unknown) =>
    selector({ threads: { threadItems: rows, newThreadId } }),
  );
}

/** A local row that already has its session id and no title (the state right after the turn is accepted). */
function sessionRow(overrides: Partial<Row> = {}): Row {
  return { id: 'item-1', remoteId: 'sess-1', title: undefined, status: 'regular', ...overrides };
}

/** Render the row as a fresh local chat first, then as an accepted session, like the real thread-list item. */
function renderFromNewChat(row: Row = sessionRow()) {
  mockThreadItems([{ ...row, remoteId: undefined, status: 'new' }]);
  const view = renderHook(() => useSyncSessionTitle());
  mockThreadItems([row]);
  view.rerender();
  return view;
}

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('useSyncSessionTitle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    itemState.title = undefined;
    generateTitle.mockClear();
    getState.mockClear();
    item.mockClear();
    fetchSessionDetail.mockReset();
    fetchSessionDetail.mockResolvedValue(undefined);
    reload.mockClear();
    invalidateSessionLists.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads a fresh session and applies the title once an untitled local row gets a session id', async () => {
    generateTitle.mockImplementationOnce(async () => {
      itemState.title = 'Derived title';
    });
    renderFromNewChat();
    await flush();

    expect(item).toHaveBeenCalledWith({ id: 'item-1' });
    expect(fetchSessionDetail).toHaveBeenCalledWith({
      queryClient: mockQueryClient,
      server: mockServer,
      sessionId: 'sess-1',
      fresh: true,
    });
    expect(generateTitle).toHaveBeenCalledTimes(1);
    expect(invalidateSessionLists).toHaveBeenCalledWith(mockQueryClient);

    await advance(POLL_INTERVAL_MS * 3);
    expect(generateTitle).toHaveBeenCalledTimes(1);
  });

  it('keeps polling until the server title arrives', async () => {
    renderFromNewChat();
    await flush();
    expect(generateTitle).toHaveBeenCalledTimes(1);
    expect(invalidateSessionLists).not.toHaveBeenCalled();

    generateTitle.mockImplementationOnce(async () => {
      itemState.title = 'Late title';
    });
    await advance(POLL_INTERVAL_MS);
    expect(generateTitle).toHaveBeenCalledTimes(2);
    expect(invalidateSessionLists).toHaveBeenCalledTimes(1);

    await advance(POLL_INTERVAL_MS * 3);
    expect(generateTitle).toHaveBeenCalledTimes(2);
  });

  it('tracks a session that was accepted after the user already opened another chat', async () => {
    mockThreadItems([
      sessionRow({ remoteId: undefined, status: 'new' }),
      sessionRow({ id: 'item-2', remoteId: 'sess-2', title: 'Other' }),
    ]);
    const { rerender } = renderHook(() => useSyncSessionTitle());
    await flush();

    mockThreadItems([sessionRow(), sessionRow({ id: 'item-2', remoteId: 'sess-2', title: 'Other' })]);
    rerender();
    generateTitle.mockImplementationOnce(async () => {
      itemState.title = 'Background title';
    });
    await flush();

    expect(item).toHaveBeenCalledWith({ id: 'item-1' });
    expect(fetchSessionDetail).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'sess-1' }));
    expect(invalidateSessionLists).toHaveBeenCalledTimes(1);
  });

  it('retries when a read fails', async () => {
    generateTitle.mockRejectedValueOnce(new Error('row not initialized'));
    renderFromNewChat();
    await flush();
    expect(generateTitle).toHaveBeenCalledTimes(1);

    generateTitle.mockImplementationOnce(async () => {
      itemState.title = 'Recovered';
    });
    await advance(POLL_INTERVAL_MS);

    expect(generateTitle).toHaveBeenCalledTimes(2);
    expect(invalidateSessionLists).toHaveBeenCalledTimes(1);
  });

  it('starts only one poll per session', async () => {
    const { rerender } = renderFromNewChat();
    await flush();

    mockThreadItems([sessionRow({ title: undefined })]);
    rerender();
    await flush();

    expect(generateTitle).toHaveBeenCalledTimes(1);
  });

  it('gives up after the attempt limit', async () => {
    renderFromNewChat();
    await advance(POLL_INTERVAL_MS * (MAX_ATTEMPTS + 5));

    expect(generateTitle).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(invalidateSessionLists).not.toHaveBeenCalled();
  });

  it('stops polling when the container unmounts', async () => {
    const { unmount } = renderFromNewChat();
    await flush();
    expect(generateTitle).toHaveBeenCalledTimes(1);

    unmount();
    await advance(POLL_INTERVAL_MS * 3);

    expect(generateTitle).toHaveBeenCalledTimes(1);
  });

  it('tracks the unsent chat even when it is never listed as a new row', async () => {
    mockThreadItems([], 'item-1');
    const { rerender } = renderHook(() => useSyncSessionTitle());
    mockThreadItems([sessionRow()]);
    rerender();
    await flush();

    expect(generateTitle).toHaveBeenCalledTimes(1);
  });

  it('skips rows that already have a title', async () => {
    renderFromNewChat(sessionRow({ title: 'Existing title' }));
    await flush();

    expect(generateTitle).not.toHaveBeenCalled();
  });

  it('skips old untitled history rows', async () => {
    mockThreadItems([sessionRow({ lastMessageAt: new Date(Date.now() - 60 * 60_000) })]);
    renderHook(() => useSyncSessionTitle());
    await flush();

    expect(fetchSessionDetail).not.toHaveBeenCalled();
    expect(generateTitle).not.toHaveBeenCalled();
  });

  it('reloads the list for a recent untitled history row once the server has its title', async () => {
    // New Chat remounts the runtime, so the session returns as a history row with no live thread.
    mockThreadItems([sessionRow({ id: 'sess-1', lastMessageAt: new Date() })]);
    renderHook(() => useSyncSessionTitle());
    await flush();
    expect(fetchSessionDetail).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();

    fetchSessionDetail.mockResolvedValue({ title: 'Derived title' });
    await advance(POLL_INTERVAL_MS);

    expect(invalidateSessionLists).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(generateTitle).not.toHaveBeenCalled();

    await advance(POLL_INTERVAL_MS * 3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('skips rows without a remote id', async () => {
    mockThreadItems([sessionRow({ remoteId: undefined, status: 'new' })]);
    renderHook(() => useSyncSessionTitle());
    await flush();

    expect(generateTitle).not.toHaveBeenCalled();
  });
});
