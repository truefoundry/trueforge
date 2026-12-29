// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useSessionLiveStream, type SessionLiveStream } from '@/hooks/useSessionLiveStream.js';
import type { AgentChatServer, SessionEventItem, TurnStreamingEvent } from '@/server/types.js';
import { createMockAgentUIServer } from '../server/mockServer.js';

type Subscribe = NonNullable<AgentChatServer['subscribeToTurn']>;
type SubscribeRequest = Parameters<Subscribe>[0];

const createdAt = '2026-01-01T00:00:00.000Z';

const baseEvents: SessionEventItem[] = [
  {
    turnId: 'turn-1',
    event: {
      type: 'turn.created',
      id: 'e1',
      turnId: 'turn-1',
      input: [{ type: 'user.message', content: 'hello' }],
      createdAt,
    },
  },
  {
    turnId: 'turn-1',
    event: { type: 'model.message', id: 'e2', threadId: 'main', content: 'first', finishReason: 'stop', createdAt },
  },
];

const shell: TurnStreamingEvent = { type: 'model.message', id: 'e3', threadId: 'main', createdAt };
const done = { type: 'turn.done', id: 'e9', state: { status: 'done', completedAt: createdAt }, createdAt } as const;

function delta(content: string): TurnStreamingEvent {
  return { type: 'model.message.delta', id: 'e3', threadId: 'main', content };
}

function controllableStream() {
  const queue: TurnStreamingEvent[] = [];
  let wake: (() => void) | undefined;
  const requests: SubscribeRequest[] = [];
  const subscribeToTurn: Subscribe = async function* (request) {
    requests.push(request);
    request.abortSignal?.addEventListener('abort', () => wake?.());
    while (!request.abortSignal?.aborted) {
      const event = queue.shift();
      if (event != null) {
        yield { event };
        continue;
      }
      await new Promise<void>(resolve => {
        wake = resolve;
      });
    }
  };
  return {
    server: createMockAgentUIServer({ subscribeToTurn }),
    requests,
    push: (...events: TurnStreamingEvent[]) => {
      queue.push(...events);
      wake?.();
    },
  };
}

type Props = Parameters<typeof useSessionLiveStream>[0];

function text(messages: ReturnType<typeof useSessionLiveStream>['messages']): string {
  return JSON.stringify(messages?.filter(message => message.role === 'assistant').map(message => message.content));
}

function renderLive(server: AgentChatServer, liveStream?: SessionLiveStream) {
  const initialProps: Props = { server, sessionId: 'sess-1', events: baseEvents, liveStream };
  const view = renderHook((props: Props) => useSessionLiveStream(props), { initialProps });
  return { ...view, update: (patch: Partial<Props>) => view.rerender({ ...initialProps, ...patch }) };
}

describe('useSessionLiveStream', () => {
  it('follows the open turn from the loaded cursor and reports when it finishes', async () => {
    const stream = controllableStream();
    const onDone = vi.fn();
    const { result, update } = renderLive(stream.server, { refreshKey: 0, onDone });

    await waitFor(() => expect(result.current.liveTurn).toEqual({ turnId: 'turn-1', streaming: true }));
    expect(stream.requests[0]).toMatchObject({ sessionId: 'sess-1', turnId: 'turn-1', fromEventId: 'e2' });

    act(() => stream.push(shell, delta('second')));
    await waitFor(() => expect(text(result.current.messages)).toContain('second'));
    expect(text(result.current.messages)).toContain('first');

    act(() => stream.push(done));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('sess-1'));
    expect(result.current.liveTurn).toEqual({ turnId: 'turn-1', streaming: false });
    expect(text(result.current.messages)).toContain('second');

    update({ events: [...baseEvents, { turnId: 'turn-1', event: done }] });
    await waitFor(() => expect(result.current.liveTurn).toBeUndefined());
    expect(stream.requests).toHaveLength(1);
  });

  it('resubscribes when the session is refreshed', async () => {
    const stream = controllableStream();
    const onDone = vi.fn();
    const { update } = renderLive(stream.server, { refreshKey: 0, onDone });
    await waitFor(() => expect(stream.requests).toHaveLength(1));

    update({ liveStream: { refreshKey: 1, onDone } });
    await waitFor(() => expect(stream.requests).toHaveLength(2));
    expect(stream.requests[0]?.abortSignal?.aborted).toBe(true);
  });

  it('reconnects from the last streamed event after a dropped subscription', async () => {
    const requests: SubscribeRequest[] = [];
    const server = createMockAgentUIServer({
      subscribeToTurn: async function* (request) {
        requests.push(request);
        if (requests.length === 1) {
          yield { event: shell };
          yield { event: delta('dropped') };
          return;
        }
        yield { event: done };
      },
    });
    const onDone = vi.fn();
    const { result } = renderLive(server, { refreshKey: 0, onDone });
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('sess-1'), { timeout: 3000 });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({ fromEventId: 'e3' });
    expect(text(result.current.messages)).toContain('dropped');
  });

  it('projects a static snapshot without subscribing when streaming is off', async () => {
    const stream = controllableStream();
    const { result } = renderLive(stream.server);
    await waitFor(() => expect(text(result.current.messages)).toContain('first'));
    expect(result.current.liveTurn).toBeUndefined();
    expect(stream.requests).toHaveLength(0);
  });

  it('aborts the subscription on unmount', async () => {
    const stream = controllableStream();
    const onDone = vi.fn();
    const { result, unmount } = renderLive(stream.server, { refreshKey: 0, onDone });
    await waitFor(() => expect(result.current.liveTurn?.streaming).toBe(true));
    unmount();
    expect(stream.requests[0]?.abortSignal?.aborted).toBe(true);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('falls back to the snapshot when the stream fails', async () => {
    const subscribeToTurn = vi.fn<Subscribe>(async function* () {
      yield { event: shell };
    });
    const onDone = vi.fn();
    const { result } = renderLive(createMockAgentUIServer({ subscribeToTurn }), { refreshKey: 0, onDone });
    await waitFor(() => expect(result.current.liveTurn?.streaming).toBe(true));
    await waitFor(() => expect(result.current.liveTurn).toBeUndefined(), { timeout: 5000 });
    expect(onDone).not.toHaveBeenCalled();
  });

  it('does not subscribe when the turn already finished', async () => {
    const stream = controllableStream();
    const server = createMockAgentUIServer({
      subscribeToTurn: stream.server.subscribeToTurn,
      getTurn: async () => ({ id: 'turn-1', sessionId: 'sess-1', state: done.state, createdAt }),
    });
    const { result } = renderLive(server, { refreshKey: 0, onDone: vi.fn() });
    await waitFor(() => expect(result.current.messages).toBeDefined());
    expect(result.current.liveTurn).toBeUndefined();
    expect(stream.requests).toHaveLength(0);
  });

  it('reloads without retrying when the turn finished before the subscribe', async () => {
    const gone = Object.assign(new Error('stream gone'), { statusCode: 412 });
    const subscribeToTurn = vi.fn<Subscribe>(async function* () {
      yield* [];
      throw gone;
    });
    const onDone = vi.fn();
    const { result } = renderLive(createMockAgentUIServer({ subscribeToTurn }), { refreshKey: 0, onDone });

    await waitFor(() => expect(onDone).toHaveBeenCalledWith('sess-1'));
    expect(subscribeToTurn).toHaveBeenCalledTimes(1);
    expect(result.current.liveTurn).toBeUndefined();
  });
});
