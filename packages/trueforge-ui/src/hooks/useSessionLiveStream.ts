'use client';

import type { ThreadMessageLike } from '@assistant-ui/react';
import {
  convertTurnsToThreadMessages,
  EVENT_TYPE,
  followRunningTurn,
} from '@truefoundry/trueforge-assistant-ui-runtime';
import { useEffect, useRef, useState } from 'react';

import type { AgentChatServer, SessionEventItem } from '../server/types.js';
import { createCachedListEventsBridge } from '../utils/cachedListEventsBridge.js';

/** Asks the session timeline to follow an open turn as it streams. */
export type SessionLiveStream = {
  turnId: string;
  /** Bump to reattach after the stream stopped early. */
  restartKey: number;
  /** Called once the stream finishes or stops early, so the caller can reload the snapshot. */
  onSettled: (sessionId: string) => void;
};

type Source = {
  server: AgentChatServer;
  sessionId: string;
  events: SessionEventItem[];
  turnId: string | undefined;
  restartKey: number;
};

type Loaded = {
  source: Source;
  messages: ThreadMessageLike[];
  stream: 'none' | 'streaming' | 'done' | 'stopped';
  /** Snapshot on screen when the stream stopped. */
  settledOn?: SessionEventItem[];
};

function hasTurnEvent({
  events,
  turnId,
  type,
}: {
  events: SessionEventItem[];
  turnId: string;
  type: typeof EVENT_TYPE.TURN_CREATED | typeof EVENT_TYPE.TURN_DONE;
}): boolean {
  return events.some(item => item.turnId === turnId && item.event.type === type);
}

function keepSource({ current, next, loaded }: { current: Source; next: Source; loaded: Loaded | undefined }) {
  if (current.server !== next.server || current.sessionId !== next.sessionId) return false;
  const sameTurn = next.turnId === undefined || next.turnId === current.turnId;
  const stream = loaded?.source === current ? loaded.stream : 'none';
  if (current.turnId !== undefined && sameTurn) {
    // While a turn streams, background snapshot refreshes leave the live stream connected.
    if (stream === 'streaming') return true;
    // After the stream stops, keep its messages until a newer snapshot replaces them.
    if (
      loaded?.settledOn !== undefined &&
      loaded.settledOn === next.events &&
      (next.turnId === undefined || current.restartKey === next.restartKey)
    ) {
      return true;
    }
  }
  return current.events === next.events && current.turnId === next.turnId && current.restartKey === next.restartKey;
}

/** Keep a display-only user boundary on the open turn so its live output stays in its own section. */
function withProjectedInput(server: AgentChatServer, events: SessionEventItem[]): AgentChatServer['getTurn'] {
  return async req => {
    const turn = await server.getTurn(req);
    if (turn.input?.some(item => item.type === EVENT_TYPE.USER_MESSAGE)) return turn;
    const created = events.find(item => item.turnId === turn.id && item.event.type === EVENT_TYPE.TURN_CREATED);
    const boundary =
      created?.event.type === EVENT_TYPE.TURN_CREATED
        ? created.event.input?.find(item => item.type === EVENT_TYPE.USER_MESSAGE)
        : undefined;
    return boundary === undefined ? turn : { ...turn, input: [...(turn.input ?? []), boundary] };
  };
}

/** Projects session events into messages and follows the open turn through the chat stream. */
export function useSessionLiveStream({
  server,
  sessionId,
  events,
  liveStream,
}: {
  server: AgentChatServer;
  sessionId: string;
  events: SessionEventItem[];
  liveStream: SessionLiveStream | undefined;
}): {
  messages: ThreadMessageLike[] | undefined;
  loadFailed: boolean;
  liveTurn: { turnId: string; streaming: boolean } | undefined;
} {
  const onSettledRef = useRef(liveStream?.onSettled);
  if (liveStream != null) onSettledRef.current = liveStream.onSettled;
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const [loaded, setLoaded] = useState<Loaded>();
  const [failed, setFailed] = useState<Source>();
  // A turn that already streamed once waits for a restart before attaching again.
  const attemptedRef = useRef<string | undefined>(undefined);

  const turnId =
    liveStream != null &&
    server.subscribeToTurn != null &&
    hasTurnEvent({ events, turnId: liveStream.turnId, type: EVENT_TYPE.TURN_CREATED }) &&
    !hasTurnEvent({ events, turnId: liveStream.turnId, type: EVENT_TYPE.TURN_DONE })
      ? liveStream.turnId
      : undefined;
  const next: Source = { server, sessionId, events, turnId, restartKey: liveStream?.restartKey ?? 0 };
  const [source, setSource] = useState(next);
  const active = keepSource({ current: source, next, loaded }) ? source : next;
  if (active !== source) setSource(active);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const { server: base, sessionId: id, events: items, turnId: followId } = source;
    const bridge = createCachedListEventsBridge(items, { allAtOnce: true });
    // Events already include every turn.created / turn.done, so skip listTurns.
    const chatServer: AgentChatServer = {
      ...base,
      listEvents: req => bridge.listEvents(req),
      listTurns: async () => ({ data: [] }),
      ...(followId === undefined ? {} : { getTurn: withProjectedInput(base, items) }),
    };
    const attempt = followId === undefined ? undefined : JSON.stringify([id, followId, source.restartKey]);

    let following = false;
    const run = async () => {
      let observer;
      try {
        observer = await convertTurnsToThreadMessages(chatServer, id);
      } catch {
        if (!signal.aborted) setFailed(source);
        return;
      }
      if (signal.aborted) return;
      const publish = (messages: ThreadMessageLike[], stream: Loaded['stream']) => {
        setLoaded({ source, messages, stream });
      };
      const settle = (messages: ThreadMessageLike[], stream: 'done' | 'stopped') => {
        following = false;
        setLoaded({ source, messages, stream, settledOn: eventsRef.current });
        onSettledRef.current?.(id);
      };
      if (followId === undefined || attemptedRef.current === attempt) {
        publish(observer.messages, 'none');
        return;
      }
      attemptedRef.current = attempt;
      following = true;
      let messages: ThreadMessageLike[] = observer.messages;
      if (observer.runningTurn?.id !== followId) {
        // The turn finished between loading events and checking it, so reload the snapshot.
        settle(messages, 'done');
        return;
      }
      publish(messages, 'streaming');
      const result = await followRunningTurn({
        server: chatServer,
        sessionId: id,
        session: observer,
        abortSignal: signal,
        onMessages: updated => {
          messages = updated;
          publish(updated, 'streaming');
        },
      }).catch(() => 'ended' as const);
      if (signal.aborted || result === 'aborted') return;
      settle(messages, result === 'done' ? 'done' : 'stopped');
    };
    void run();

    return () => {
      controller.abort();
      // When this stream is torn down mid-flight, a later mount may attach to the same turn again.
      if (following) attemptedRef.current = undefined;
    };
  }, [source]);

  // When events refresh for the same session(reload), keep the last messages so the scroll container stays mounted.
  const current = loaded?.source.sessionId === sessionId ? loaded : undefined;
  const liveTurnId = current?.stream === 'streaming' || current?.stream === 'done' ? current.source.turnId : undefined;
  return {
    messages: current?.messages,
    loadFailed: failed === source,
    liveTurn: liveTurnId === undefined ? undefined : { turnId: liveTurnId, streaming: current?.stream === 'streaming' },
  };
}
