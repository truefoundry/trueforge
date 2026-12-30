// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentSessions } from '@/atoms/agent-details/AgentSessions.js';
import { OPEN_SESSION_TURN_POLL_MS } from '@/atoms/lib/sessionListPoll.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider } from '@/server/ShellModeContext.js';
import type { Session, SessionEventItem, SessionListEntry } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { createMockAgentUIServer } from '../../server/mockServer.js';

const row: SessionListEntry = {
  id: 'sess-1',
  title: 'Slack thread',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  lastActivityAt: '2026-01-02T00:00:00.000Z',
  metrics: { totalTurns: 1, totalCostInUsd: 0, totalDurationMs: 1000 },
};

function turnEvents(turnId: string, text: string, previousTurnId: string | null): SessionEventItem[] {
  const createdAt = '2026-01-01T00:00:00.000Z';
  return [
    {
      turnId,
      event: {
        type: 'turn.created',
        id: `${turnId}-created`,
        turnId,
        previousTurnId,
        input: [{ type: 'user.message', content: text }],
        state: { status: 'running' },
        createdAt,
        threadId: null,
      },
    },
    {
      turnId,
      event: {
        type: 'turn.done',
        id: `${turnId}-done`,
        state: { status: 'done', completedAt: createdAt, output: null, requiredActions: [] },
        createdAt,
        threadId: null,
      },
    },
  ];
}

function session({ updatedAt, turnId }: { updatedAt: string; turnId: string }): Session {
  return {
    id: 'sess-1',
    title: 'Slack thread',
    isMutable: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt,
    lastTurnDetails: { id: turnId, state: { status: 'done' } },
  };
}

describe('AgentSessions turn polling', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a turn that arrived after the session was opened, without the reload spinner', async () => {
    let current = session({ updatedAt: '2026-01-02T00:00:00.000Z', turnId: 'turn-1' });
    let events = turnEvents('turn-1', 'first message', null);
    const getSession = vi.fn(async () => current);
    const listSessionEvents = vi.fn(async () => ({ data: [...events].reverse() }));

    render(
      <MemoryRouter>
        <SlotsProvider
          overrides={{
            AgentSessionTimelineContainer: ({ events }: { events?: SessionEventItem[] }) => (
              <div>
                {(events ?? [])
                  .flatMap(item =>
                    item.event.type === 'turn.created'
                      ? (item.event.input ?? []).flatMap(part =>
                          part.type === 'user.message' && typeof part.content === 'string' ? [part.content] : [],
                        )
                      : [],
                  )
                  .join('|')}
              </div>
            ),
          }}
        >
          <ServerProvider
            server={createMockAgentUIServer({
              getSession,
              sessions: {
                getAgent: async () => {
                  throw new Error('unused');
                },
                getCodeSnippets: async () => [],
                listSessions: async () => ({ data: [row] }),
                listSessionEvents,
              },
            })}
          >
            <ShellModeProvider>
              <AgentSessions agentId="agent-1" />
            </ShellModeProvider>
          </ServerProvider>
        </SlotsProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByText('Slack thread'));
    expect(await screen.findByText('first message')).toBeInTheDocument();
    const fetchesAfterOpen = getSession.mock.calls.length;

    current = session({ updatedAt: '2026-01-02T00:01:00.000Z', turnId: 'turn-2' });
    events = [...turnEvents('turn-1', 'first message', null), ...turnEvents('turn-2', 'from slack', 'turn-1')];

    await act(async () => {
      vi.advanceTimersByTime(OPEN_SESSION_TURN_POLL_MS);
      await Promise.resolve();
    });

    await waitFor(() => expect(getSession.mock.calls.length).toBeGreaterThan(fetchesAfterOpen));
    expect(await screen.findByText('first message|from slack')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload session' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reload session' }).querySelector('.animate-spin')).toBeNull();
  });
  it('keeps the reload control idle while a polled turn loads its timeline', async () => {
    // The query cache outlives a test, so this one needs its own session id.
    let current: Session = { ...session({ updatedAt: '2026-01-02T00:00:00.000Z', turnId: 'turn-1' }), id: 'sess-spin' };
    let releaseEvents: (() => void) | undefined;
    let events = turnEvents('turn-1', 'first message', null);
    const listSessionEvents = vi.fn(async () => {
      const snapshot = [...events].reverse();
      if (current.lastTurnDetails?.id === 'turn-1') return { data: snapshot };
      await new Promise<void>(resolve => {
        releaseEvents = resolve;
      });
      return { data: snapshot };
    });

    render(
      <MemoryRouter>
        <SlotsProvider overrides={{ AgentSessionTimelineContainer: () => <div>timeline</div> }}>
          <ServerProvider
            server={createMockAgentUIServer({
              getSession: async () => current,
              sessions: {
                getAgent: async () => {
                  throw new Error('unused');
                },
                getCodeSnippets: async () => [],
                listSessions: async () => ({ data: [{ ...row, id: 'sess-spin', title: 'Spin thread' }] }),
                listSessionEvents,
              },
            })}
          >
            <ShellModeProvider>
              <AgentSessions agentId="agent-1" />
            </ShellModeProvider>
          </ServerProvider>
        </SlotsProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByText('Spin thread'));
    await screen.findByText('timeline');
    const eventCallsAfterOpen = listSessionEvents.mock.calls.length;

    current = { ...session({ updatedAt: '2026-01-02T00:01:00.000Z', turnId: 'turn-2' }), id: 'sess-spin' };
    events = [...turnEvents('turn-1', 'first message', null), ...turnEvents('turn-2', 'from slack', 'turn-1')];
    await act(async () => {
      vi.advanceTimersByTime(OPEN_SESSION_TURN_POLL_MS);
      await Promise.resolve();
    });
    await waitFor(() => expect(listSessionEvents.mock.calls.length).toBeGreaterThan(eventCallsAfterOpen));

    expect(screen.getByRole('button', { name: 'Reload session' }).querySelector('.animate-spin')).toBeNull();
    expect(screen.getByRole('button', { name: 'Reload session' })).not.toBeDisabled();
    await act(async () => {
      releaseEvents?.();
    });
  });

  it('refetches events and shows the resumed turn when a paused turn starts running', async () => {
    const createdAt = '2026-01-01T00:00:00.000Z';
    const created: SessionEventItem = {
      turnId: 'turn-1',
      event: {
        type: 'turn.created',
        id: 'turn-1-created',
        turnId: 'turn-1',
        previousTurnId: null,
        input: [{ type: 'user.message', content: 'approve me' }],
        state: { status: 'running' },
        createdAt,
        threadId: null,
      },
    };
    const resumed: SessionEventItem = {
      turnId: 'turn-1',
      event: {
        type: 'model.message',
        id: 'm1',
        threadId: 'main',
        content: 'resumed output',
        finishReason: 'stop',
        createdAt,
      },
    };
    // The query cache outlives a test, so this one needs its own session id.
    const base = { ...session({ updatedAt: '2026-01-02T00:00:00.000Z', turnId: 'turn-1' }), id: 'sess-resume' };
    let current: Session = { ...base, lastTurnDetails: { id: 'turn-1', state: { status: 'paused' } } };
    let events: SessionEventItem[] = [created];
    const listSessionEvents = vi.fn(async () => ({ data: [...events].reverse() }));

    render(
      <MemoryRouter>
        <SlotsProvider
          overrides={{
            AgentSessionTimelineContainer: ({ events: shown }: { events?: SessionEventItem[] }) => (
              <div>{(shown ?? []).map(item => item.event.type).join('|')}</div>
            ),
          }}
        >
          <ServerProvider
            server={createMockAgentUIServer({
              getSession: async () => current,
              sessions: {
                getAgent: async () => {
                  throw new Error('unused');
                },
                getCodeSnippets: async () => [],
                listSessions: async () => ({ data: [{ ...row, id: 'sess-resume', title: 'Resume thread' }] }),
                listSessionEvents,
              },
            })}
          >
            <ShellModeProvider>
              <AgentSessions agentId="agent-1" />
            </ShellModeProvider>
          </ServerProvider>
        </SlotsProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByText('Resume thread'));
    expect(await screen.findByText('turn.created')).toBeInTheDocument();
    const eventCallsWhilePaused = listSessionEvents.mock.calls.length;

    // The server bumps `updatedAt` on every status change, including paused to running.
    current = {
      ...base,
      updatedAt: '2026-01-02T00:01:00.000Z',
      lastTurnDetails: { id: 'turn-1', state: { status: 'running' } },
    };
    events = [created, resumed];
    await act(async () => {
      vi.advanceTimersByTime(OPEN_SESSION_TURN_POLL_MS);
      await Promise.resolve();
    });

    expect(await screen.findByText('turn.created|model.message')).toBeInTheDocument();
    expect(listSessionEvents.mock.calls.length).toBeGreaterThan(eventCallsWhilePaused);
  });

  describe.each([
    { name: 'a server that can stream', stream: true, refetches: false },
    { name: 'a server that cannot stream', stream: false, refetches: true },
  ])('running turn on $name', ({ stream, refetches }) => {
    it(`${refetches ? 'polls' : 'does not poll'} events while the turn runs`, async () => {
      // The query cache outlives a test, so each case needs its own session id.
      const runningRow: SessionListEntry = { ...row, id: `sess-running-${stream}`, title: 'Running thread' };
      const running: Session = {
        ...session({ updatedAt: '2026-01-02T00:00:00.000Z', turnId: 'turn-1' }),
        id: runningRow.id,
        lastTurnDetails: { id: 'turn-1', state: { status: 'running' } },
      };
      const listSessionEvents = vi.fn(async () => ({ data: turnEvents('turn-1', 'first message', null) }));

      render(
        <MemoryRouter>
          <SlotsProvider overrides={{ AgentSessionTimelineContainer: () => <div>timeline</div> }}>
            <ServerProvider
              server={createMockAgentUIServer({
                getSession: async () => running,
                ...(stream ? {} : { subscribeToTurn: undefined }),
                sessions: {
                  getAgent: async () => {
                    throw new Error('unused');
                  },
                  getCodeSnippets: async () => [],
                  listSessions: async () => ({ data: [runningRow] }),
                  listSessionEvents,
                },
              })}
            >
              <ShellModeProvider>
                <AgentSessions agentId="agent-1" />
              </ShellModeProvider>
            </ServerProvider>
          </SlotsProvider>
        </MemoryRouter>,
      );

      fireEvent.click(await screen.findByText('Running thread'));
      await screen.findByText('timeline');
      const afterOpen = listSessionEvents.mock.calls.length;

      await act(async () => {
        vi.advanceTimersByTime(OPEN_SESSION_TURN_POLL_MS * 2);
        await Promise.resolve();
      });

      if (refetches) await waitFor(() => expect(listSessionEvents.mock.calls.length).toBeGreaterThan(afterOpen));
      else expect(listSessionEvents.mock.calls.length).toBe(afterOpen);
    });
  });
});
