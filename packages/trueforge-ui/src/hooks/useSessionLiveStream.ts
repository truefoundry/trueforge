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

/** Asks the session timeline to stream its running turn. */
export type SessionLiveStream = {
  /** Bump to reload and resubscribe even when the events are unchanged. */
  refreshKey: number;
  /** Called once the streamed turn finishes, so the caller can reload the snapshot. */
  onDone: (sessionId: string) => void;
};

type Loaded = {
  sessionId: string;
  messages: ThreadMessageLike[];
  liveTurn?: { turnId: string; streaming: boolean };
};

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

/** Projects session events into messages and streams the running turn through the chat stream. */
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
}): { messages: ThreadMessageLike[] | undefined; loadFailed: boolean; liveTurn: Loaded['liveTurn'] } {
  const [loaded, setLoaded] = useState<Loaded>();
  const [loadFailed, setLoadFailed] = useState(false);
  const onDoneRef = useRef(liveStream?.onDone);
  onDoneRef.current = liveStream?.onDone;
  const refreshKey = liveStream?.refreshKey;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoadFailed(false);
    const bridge = createCachedListEventsBridge(events, { allAtOnce: true });
    // Events already include every turn.created / turn.done, so skip listTurns.
    const chatServer: AgentChatServer = {
      ...server,
      listEvents: req => bridge.listEvents(req),
      listTurns: async () => ({ data: [] }),
      ...(refreshKey === undefined ? {} : { getTurn: withProjectedInput(server, events) }),
    };

    const run = async () => {
      const session = await convertTurnsToThreadMessages(chatServer, sessionId).catch(() => undefined);
      if (signal.aborted) return;
      if (session === undefined) {
        setLoadFailed(true);
        return;
      }
      const turnId = session.runningTurn?.id;
      if (refreshKey === undefined || turnId === undefined || server.subscribeToTurn == null) {
        setLoaded({ sessionId, messages: session.messages });
        return;
      }
      let messages: ThreadMessageLike[] = session.messages;
      const publish = (streaming: boolean) => setLoaded({ sessionId, messages, liveTurn: { turnId, streaming } });
      publish(true);
      const result = await followRunningTurn({
        server: chatServer,
        sessionId,
        session,
        abortSignal: signal,
        onMessages: updated => {
          messages = updated;
          publish(true);
        },
      }).catch(() => 'ended' as const);
      if (signal.aborted) return;
      // Only a finished turn reloads the snapshot, so a failing stream cannot restart itself in a loop.
      if (result === 'done') {
        publish(false);
        onDoneRef.current?.(sessionId);
      } else if (result === 'gone') {
        // The turn finished before we subscribed; reload now instead of waiting for the next detail poll.
        setLoaded({ sessionId, messages });
        onDoneRef.current?.(sessionId);
      } else {
        setLoaded({ sessionId, messages });
      }
    };
    void run();

    return () => controller.abort();
  }, [events, refreshKey, server, sessionId]);

  // When events refresh for the same session(reload), keep the last messages so the scroll container stays mounted.
  const current = loaded?.sessionId === sessionId ? loaded : undefined;
  return { messages: current?.messages, loadFailed, liveTurn: current?.liveTurn };
}
