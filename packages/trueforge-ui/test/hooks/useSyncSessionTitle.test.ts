// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useThreadIsRunning = vi.fn(() => false);
const useAuiState = vi.fn();
const generateTitle = vi.fn(async () => undefined);
const rename = vi.fn(async () => undefined);
const fetchSessionDetail = vi.fn(async (_options?: unknown) => undefined);
const invalidateSessionLists = vi.fn(async (_queryClient?: unknown) => undefined);
const mockServer = { getSession: vi.fn() };
const mockQueryClient = {};

vi.mock('@assistant-ui/core/react', () => ({
  useThreadIsRunning: () => useThreadIsRunning(),
}));

vi.mock('@/assistant-ui.js', () => ({
  useAui: () => ({
    threadListItem: () => ({ generateTitle, rename }),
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

function mockThreadListItem(item: {
  remoteId: string | undefined;
  title: string | undefined;
  firstUserMessageId?: string;
}) {
  useAuiState.mockImplementation((selector: (state: unknown) => unknown) =>
    selector({
      threadListItem: { remoteId: item.remoteId, title: item.title },
      thread: {
        messages: item.firstUserMessageId == null ? [] : [{ id: item.firstUserMessageId, role: 'user' }],
      },
    }),
  );
}

async function finishTurn() {
  useThreadIsRunning.mockReturnValue(true);
  const { rerender } = renderHook(() => useSyncSessionTitle());
  useThreadIsRunning.mockReturnValue(false);
  rerender();
  await act(async () => {
    await Promise.resolve();
  });
}

describe('useSyncSessionTitle', () => {
  beforeEach(() => {
    useThreadIsRunning.mockReturnValue(false);
    generateTitle.mockClear();
    rename.mockClear();
    fetchSessionDetail.mockClear();
    invalidateSessionLists.mockClear();
    mockThreadListItem({ remoteId: 'sess-1', title: undefined });
  });

  it('generates the title without renaming after a turn finishes', async () => {
    await finishTurn();

    expect(fetchSessionDetail).toHaveBeenCalledWith({
      queryClient: mockQueryClient,
      server: mockServer,
      sessionId: 'sess-1',
      fresh: true,
    });
    expect(generateTitle).toHaveBeenCalledTimes(1);
    expect(rename).not.toHaveBeenCalled();
  });

  it('attempts only once per session even when no title arrives', async () => {
    useThreadIsRunning.mockReturnValue(true);
    const { rerender } = renderHook(() => useSyncSessionTitle());
    for (let i = 0; i < 2; i++) {
      useThreadIsRunning.mockReturnValue(false);
      rerender();
      useThreadIsRunning.mockReturnValue(true);
      rerender();
    }
    useThreadIsRunning.mockReturnValue(false);
    rerender();
    await act(async () => {
      await Promise.resolve();
    });

    expect(generateTitle).toHaveBeenCalledTimes(1);
  });

  it('attempts again after switching to another session', async () => {
    useThreadIsRunning.mockReturnValue(true);
    const { rerender } = renderHook(() => useSyncSessionTitle());
    useThreadIsRunning.mockReturnValue(false);
    rerender();

    mockThreadListItem({ remoteId: 'sess-2', title: undefined });
    useThreadIsRunning.mockReturnValue(true);
    rerender();
    useThreadIsRunning.mockReturnValue(false);
    rerender();
    await act(async () => {
      await Promise.resolve();
    });

    expect(generateTitle).toHaveBeenCalledTimes(2);
  });

  it('does not treat leaving a running thread as the next session finishing a turn', async () => {
    mockThreadListItem({ remoteId: 'sess-1', title: 'Running thread' });
    useThreadIsRunning.mockReturnValue(true);
    const { rerender } = renderHook(() => useSyncSessionTitle());

    mockThreadListItem({ remoteId: 'sess-2', title: undefined });
    useThreadIsRunning.mockReturnValue(false);
    rerender();
    await act(async () => {
      await Promise.resolve();
    });
    expect(generateTitle).not.toHaveBeenCalled();

    useThreadIsRunning.mockReturnValue(true);
    rerender();
    useThreadIsRunning.mockReturnValue(false);
    rerender();
    await act(async () => {
      await Promise.resolve();
    });
    expect(generateTitle).toHaveBeenCalledTimes(1);
  });

  it('skips rows that already have a title', async () => {
    mockThreadListItem({ remoteId: 'sess-1', title: 'Existing title' });

    await finishTurn();

    expect(generateTitle).not.toHaveBeenCalled();
  });

  it('skips rows without a remote id', async () => {
    mockThreadListItem({ remoteId: undefined, title: undefined });

    await finishTurn();

    expect(generateTitle).not.toHaveBeenCalled();
  });

  it('does nothing while the turn is still running', async () => {
    useThreadIsRunning.mockReturnValue(true);
    renderHook(() => useSyncSessionTitle());

    await act(async () => {
      await Promise.resolve();
    });

    expect(generateTitle).not.toHaveBeenCalled();
  });

  it('does not read the title for the optimistic user message', async () => {
    useThreadIsRunning.mockReturnValue(true);
    mockThreadListItem({ remoteId: 'sess-1', title: undefined, firstUserMessageId: 'local-turn:user' });
    renderHook(() => useSyncSessionTitle());

    await act(async () => {
      await Promise.resolve();
    });

    expect(generateTitle).not.toHaveBeenCalled();
  });

  it('reads the title once the server turn id replaces the optimistic message', async () => {
    useThreadIsRunning.mockReturnValue(true);
    mockThreadListItem({ remoteId: 'sess-1', title: undefined, firstUserMessageId: 'local-turn:user' });
    const { rerender } = renderHook(() => useSyncSessionTitle());

    mockThreadListItem({ remoteId: 'sess-1', title: undefined, firstUserMessageId: 'gateway-turn:user' });
    rerender();
    await act(async () => {
      await Promise.resolve();
    });

    expect(generateTitle).toHaveBeenCalledTimes(1);
    expect(rename).not.toHaveBeenCalled();
  });

  it('does not read the title again when the accept sync already filled it', async () => {
    useThreadIsRunning.mockReturnValue(true);
    mockThreadListItem({ remoteId: 'sess-1', title: undefined, firstUserMessageId: 'local-turn:user' });
    const { rerender } = renderHook(() => useSyncSessionTitle());

    mockThreadListItem({ remoteId: 'sess-1', title: undefined, firstUserMessageId: 'gateway-turn:user' });
    rerender();
    await act(async () => {
      await Promise.resolve();
    });

    mockThreadListItem({ remoteId: 'sess-1', title: 'Derived title', firstUserMessageId: 'gateway-turn:user' });
    useThreadIsRunning.mockReturnValue(false);
    rerender();
    await act(async () => {
      await Promise.resolve();
    });

    expect(generateTitle).toHaveBeenCalledTimes(1);
  });

  it('retries once when the turn ends and the row is still untitled', async () => {
    useThreadIsRunning.mockReturnValue(true);
    mockThreadListItem({ remoteId: 'sess-1', title: undefined, firstUserMessageId: 'local-turn:user' });
    const { rerender } = renderHook(() => useSyncSessionTitle());

    mockThreadListItem({ remoteId: 'sess-1', title: undefined, firstUserMessageId: 'gateway-turn:user' });
    rerender();
    useThreadIsRunning.mockReturnValue(false);
    rerender();
    await act(async () => {
      await Promise.resolve();
    });

    expect(generateTitle).toHaveBeenCalledTimes(2);
  });
});
