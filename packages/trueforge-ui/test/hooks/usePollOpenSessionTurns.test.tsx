// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const useThreadIsRunning = vi.fn(() => false);
const useAuiState = vi.fn();
const syncLatestTurn = vi.fn(async () => undefined);
const useTrueForgeSyncLatestTurn = vi.fn(() => syncLatestTurn);
const getSession = vi.fn();
const useOptionalServer = vi.fn((): { getSession: typeof getSession } | null => ({ getSession }));

vi.mock('@assistant-ui/core/react', () => ({
  useThreadIsRunning: () => useThreadIsRunning(),
}));

vi.mock('@/assistant-ui.js', () => ({
  useAuiState: (selector: (state: unknown) => unknown) => useAuiState(selector),
}));

vi.mock('@truefoundry/trueforge-assistant-ui-runtime', () => ({
  useTrueForgeSyncLatestTurn: () => useTrueForgeSyncLatestTurn(),
}));

vi.mock('@/server/ServerContext.js', () => ({
  useOptionalServer: () => useOptionalServer(),
}));

import { OPEN_SESSION_TURN_POLL_MS, usePollOpenSessionTurns } from '@/hooks/usePollOpenSessionTurns.js';

function threadState({
  remoteId = 'sess-1',
  isLoading = false,
  status = 'complete',
}: {
  remoteId?: string | undefined;
  isLoading?: boolean;
  status?: string;
} = {}) {
  return {
    threadListItem: { remoteId },
    thread: {
      isLoading,
      messages: [{ role: 'assistant', status: { type: status } }],
    },
  };
}

describe('usePollOpenSessionTurns', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    useThreadIsRunning.mockReturnValue(false);
    useTrueForgeSyncLatestTurn.mockReturnValue(syncLatestTurn);
    useOptionalServer.mockReturnValue({ getSession });
    syncLatestTurn.mockClear();
    getSession.mockReset();
    getSession.mockResolvedValue({
      id: 'sess-1',
      isMutable: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      lastTurnDetails: { id: 'turn-2', state: { status: 'done' } },
    });
    useAuiState.mockImplementation((selector: (state: unknown) => unknown) => selector(threadState()));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches the open session and syncs a turn that is not on screen', async () => {
    renderHook(() => usePollOpenSessionTurns());

    await act(async () => {
      await Promise.resolve();
    });
    expect(getSession).toHaveBeenCalledWith({ sessionId: 'sess-1' });
    expect(syncLatestTurn).toHaveBeenCalledWith('turn-2', 'done');

    await act(async () => {
      vi.advanceTimersByTime(OPEN_SESSION_TURN_POLL_MS);
      await Promise.resolve();
    });
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it('polls a draft chat the same way as a saved agent chat', async () => {
    getSession.mockResolvedValue({
      id: 'sess-1',
      isMutable: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      lastTurnDetails: { id: 'turn-2', state: { status: 'done' } },
    });
    renderHook(() => usePollOpenSessionTurns());

    await act(async () => {
      await Promise.resolve();
    });
    expect(syncLatestTurn).toHaveBeenCalledWith('turn-2', 'done');
  });

  it('does not poll a new chat that has no session yet', () => {
    useAuiState.mockImplementation((selector: (state: unknown) => unknown) =>
      selector({ ...threadState(), threadListItem: { remoteId: undefined } }),
    );
    renderHook(() => usePollOpenSessionTurns());
    act(() => {
      vi.advanceTimersByTime(OPEN_SESSION_TURN_POLL_MS);
    });
    expect(getSession).not.toHaveBeenCalled();
  });

  it('does not poll while a live stream is running the turn', () => {
    useThreadIsRunning.mockReturnValue(true);
    renderHook(() => usePollOpenSessionTurns());
    act(() => {
      vi.advanceTimersByTime(OPEN_SESSION_TURN_POLL_MS);
    });
    expect(getSession).not.toHaveBeenCalled();
  });

  it('keeps polling a paused turn so an approval made elsewhere is noticed', async () => {
    useAuiState.mockImplementation((selector: (state: unknown) => unknown) =>
      selector(threadState({ status: 'requires-action' })),
    );
    renderHook(() => usePollOpenSessionTurns());
    await act(async () => {
      await Promise.resolve();
    });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(syncLatestTurn).toHaveBeenCalledWith('turn-2', 'done');
  });

  it('does not poll while the tab is hidden', () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    renderHook(() => usePollOpenSessionTurns());
    act(() => {
      vi.advanceTimersByTime(OPEN_SESSION_TURN_POLL_MS);
    });
    expect(getSession).not.toHaveBeenCalled();
  });
});
