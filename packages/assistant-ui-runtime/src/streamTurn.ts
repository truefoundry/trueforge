import type { TurnStreamData } from './server/events.js';
import { EVENT_TYPE } from './server/events.js';
import type { AgentChatServer, CreateTurnUserMessageContent, PreviousTurnIdInput } from './server/types.js';

import { streamTurnEvents } from './convertTurnMessages.js';
import { earliestOpenModelMessageId, PeerThreadFoldState } from './foldPeerThreads.js';
import {
  resumeCursorCoveringOpenModelMessages,
  type TurnStreamUpdate,
  type TurnSubscribeCursor,
} from './turnStreamUpdate.js';

export interface StreamTurnOptions {
  userMessage?: CreateTurnUserMessageContent;
  /**
   * Branch anchor for createTurn. Omit for `"auto"`. Pass `"none"` for a fresh
   * root turn.
   */
  previousTurnId?: PreviousTurnIdInput;
  /** Extra headers for the turn request. */
  headers?: Record<string, string>;
}

export async function* streamTurnContent(
  server: AgentChatServer,
  sessionId: string,
  foldState: PeerThreadFoldState,
  options: StreamTurnOptions,
  abortSignal: AbortSignal,
  groupRootBaseline?: readonly string[],
  /**
   * Called once with the turn ID as soon as it becomes available (first
   * `turn.created` SSE event), plus that event's parent id when present.
   * Use this to reconcile the locally-generated optimistic ID with the real turn ID.
   */
  onTurnIdAvailable?: (turnId: string, previousTurnId?: string | null) => void,
  onSequenceNumber?: (sequenceNumber: number) => void,
  onSubscribeCursor?: (cursor: TurnSubscribeCursor) => void,
): AsyncGenerator<TurnStreamUpdate> {
  // Aborting only detaches this client from the run; the turn keeps running on
  // the backend so switching sessions (or remounting) can reattach via
  // `subscribeToTurn`. Stopping the run is an explicit `cancelSession` call.
  if (abortSignal.aborted) {
    return;
  }

  let turnIdNotified = false;
  const notifyTurnId = (turnId: string, previousTurnId?: string | null) => {
    if (!turnIdNotified) {
      onTurnIdAvailable?.(turnId, previousTurnId);
      turnIdNotified = true;
    }
  };

  const stream: AsyncIterable<TurnStreamData> = server.createTurn({
    sessionId,
    input: [{ type: EVENT_TYPE.USER_MESSAGE, content: options.userMessage ?? '' }],
    previousTurnId: options.previousTurnId ?? 'auto',
    abortSignal,
    ...(options.headers != null ? { headers: options.headers } : {}),
  });

  try {
    yield* streamTurnEvents(stream, foldState, groupRootBaseline, notifyTurnId, onSequenceNumber, onSubscribeCursor);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return;
    }
    throw error;
  }
}

export async function* resumeTurnStream(
  server: AgentChatServer,
  sessionId: string,
  turnId: string,
  foldState: PeerThreadFoldState,
  abortSignal: AbortSignal,
  subscribeCursor?: TurnSubscribeCursor,
  groupRootBaseline?: readonly string[],
  onSequenceNumber?: (sequenceNumber: number) => void,
  onSubscribeCursor?: (cursor: TurnSubscribeCursor) => void,
): AsyncGenerator<TurnStreamUpdate> {
  // Optional on custom backends. Callers detect the gap and report it, so an
  // empty stream here is safer than throwing mid-render.
  if (server.subscribeToTurn == null) {
    return;
  }

  if (abortSignal.aborted) {
    return;
  }

  try {
    yield* streamTurnEvents(
      server.subscribeToTurn({
        sessionId,
        turnId,
        ...(resumeCursorCoveringOpenModelMessages(subscribeCursor, earliestOpenModelMessageId(foldState, turnId)) ??
          {}),
        abortSignal,
      }),
      foldState,
      groupRootBaseline,
      undefined,
      onSequenceNumber,
      onSubscribeCursor,
      turnId,
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return;
    }
    throw error;
  }
}
