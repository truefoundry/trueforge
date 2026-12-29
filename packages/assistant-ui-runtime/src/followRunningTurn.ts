import type { ThreadMessage } from '@assistant-ui/core';

import { projectSessionMessages, type ConvertTurnsResult } from './convertTurnMessages.js';
import type { AgentChatServer } from './server/types.js';
import { replaceSessionSnapshot, STREAM_SEGMENT_STATUS, streamSegmentStatus } from './sessionSnapshot.js';
import {
  delayReconnect,
  isAbortError,
  isTurnStreamGoneError,
  STREAM_RECONNECT_MAX_ATTEMPTS,
  throwIfAborted,
} from './streamReconnect.js';
import { resumeTurnStream } from './streamTurn.js';
import { createSubscribeReplayProgress, type TurnStreamUpdate } from './turnStreamUpdate.js';
import {
  applyStreamUpdateToSnapshot,
  cachedCreatedAt,
  coalesceStreamUpdate,
  commitActiveStream,
  cursorForTurn,
} from './useTrueForgeAgentMessages.js';

/** A subscription that stayed open this long before closing was healthy, so its retry budget resets. */
const HEALTHY_SUBSCRIPTION_MS = 10_000;

/** `gone`: the turn's stream no longer exists, which happens when the turn finished before the subscribe. */
export type SessionFollowResult = 'done' | 'ended' | 'aborted' | 'gone';

function scheduleFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame === 'function') {
    const frame = requestAnimationFrame(callback);
    return () => {
      cancelAnimationFrame(frame);
    };
  }
  const timer = setTimeout(callback, 16);
  return () => {
    clearTimeout(timer);
  };
}

/**
 * Streams a loaded session's running turn through `onMessages` until it finishes or `abortSignal` fires.
 * Resolves `ended` when the stream stops before the turn finishes, `gone` when the server no longer has
 * the turn's stream; rejects once retries run out.
 */
export async function followRunningTurn({
  server,
  sessionId,
  session,
  abortSignal,
  onMessages,
}: {
  server: AgentChatServer;
  sessionId: string;
  session: ConvertTurnsResult;
  abortSignal: AbortSignal;
  onMessages: (messages: ThreadMessage[]) => void;
}): Promise<SessionFollowResult> {
  let snapshot = session.snapshot;
  const runningTurn = session.runningTurn;
  const createdAtById = new Map(session.messages.map(message => [message.id, message.createdAt]));
  const project = () =>
    projectSessionMessages(snapshot, {
      getCreatedAt: (messageId, fallback, replace = false) =>
        cachedCreatedAt({ cache: createdAtById, messageId, fallback, replace }),
    });
  if (runningTurn == null || server.subscribeToTurn == null) {
    return 'ended';
  }
  const turnId = runningTurn.id;
  let subscribeCursor = cursorForTurn(snapshot, turnId);
  let consecutiveFailures = 0;
  const replayProgress = createSubscribeReplayProgress();
  let pending: TurnStreamUpdate | null = null;
  let cancelFrame: (() => void) | undefined;

  const flush = () => {
    cancelFrame?.();
    cancelFrame = undefined;
    if (pending == null || abortSignal.aborted) {
      return;
    }
    snapshot = applyStreamUpdateToSnapshot({ snapshot, turnId, update: pending, subscribeCursor });
    pending = null;
    onMessages(project());
  };

  try {
    while (consecutiveFailures <= STREAM_RECONNECT_MAX_ATTEMPTS) {
      replayProgress.beginAttempt();
      const openedAt = Date.now();
      try {
        throwIfAborted(abortSignal);
        const stream = resumeTurnStream(
          server,
          sessionId,
          turnId,
          snapshot.fold,
          abortSignal,
          subscribeCursor,
          snapshot.groupRootBaseline,
          () => {
            consecutiveFailures = 0;
          },
          cursor => {
            subscribeCursor = cursor;
            if (replayProgress.observe(cursor)) {
              consecutiveFailures = 0;
            }
          },
        );
        for await (const update of stream) {
          throwIfAborted(abortSignal);
          pending = coalesceStreamUpdate(pending, update);
          cancelFrame ??= scheduleFrame(flush);
        }
        throwIfAborted(abortSignal);
        flush();
        const active = snapshot.activeStream;
        if (active == null) {
          return 'ended';
        }
        const segmentStatus = streamSegmentStatus({ turnState: active.update.turnState, segmentEnded: true });
        if (segmentStatus === STREAM_SEGMENT_STATUS.PAUSED && Date.now() - openedAt >= HEALTHY_SUBSCRIPTION_MS) {
          continue;
        }
        snapshot = commitActiveStream(replaceSessionSnapshot(snapshot, { activeStream: { ...active, segmentStatus } }));
        onMessages(project());
        return segmentStatus === STREAM_SEGMENT_STATUS.TERMINAL ? 'done' : 'ended';
      } catch (error) {
        if (isAbortError(error) || abortSignal.aborted) {
          return 'aborted';
        }
        flush();
        // A turn that finished between the events fetch and this subscribe has no stream left, so retrying only delays the reload.
        if (isTurnStreamGoneError(error)) {
          return 'gone';
        }
        // When the server times out a long-lived subscription, reconnect instead of spending the retry budget.
        if (Date.now() - openedAt >= HEALTHY_SUBSCRIPTION_MS) {
          consecutiveFailures = 0;
        }
        if (consecutiveFailures >= STREAM_RECONNECT_MAX_ATTEMPTS) {
          throw error;
        }
        consecutiveFailures += 1;
        try {
          await delayReconnect(abortSignal);
        } catch {
          return 'aborted';
        }
      }
    }
    return 'ended';
  } finally {
    cancelFrame?.();
  }
}
