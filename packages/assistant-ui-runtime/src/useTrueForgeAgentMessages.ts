'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  McpAuthRequiredEvent,
  Turn,
  TurnInboundEventItem,
  TurnInputItem,
  TurnStateCancelled,
  UserMcpAuthContinueInputEvent,
  UserMessageContent,
  UserToolApprovalInputEvent,
  UserToolApprovalPolicyInputEvent,
  UserToolResponseInputEvent,
} from './server/index.js';
import { EVENT_TYPE, TURN_CANCELLATION_REASON, TURN_STATUS } from './server/index.js';
import type { AgentChatServer, TurnStatus } from './server/types.js';

import { collectPendingApprovals, collectPendingToolResponses } from './collectPending.js';
import { ROOT_THREAD_ID } from './constants.js';
import {
  buildEditedUserMessageContent,
  buildSnapshotThroughTurn,
  computeGroupRootBaseline,
  extractTurnUserMessageContent,
  loadedRetriedTurnParent,
  prependOlderSessionHistory,
  projectSessionMessages,
  resolveGatewayBranchPreviousTurnIdForTurn,
  rewindLoadedSnapshotThroughTurn,
  rootModelMessageIdsSinceBaseline,
  userMessageContentToText,
} from './convertTurnMessages.js';
import { deriveLastUsedModel, ingestTurnEvent, resolveToolApprovalPolicyTarget } from './foldPeerThreads.js';
import { loadSessionSnapshot } from './loadSessionSnapshot.js';
import { withOptimisticMcpAuthContinue } from './mcpAuth.js';
import { isMcpServerAuthInfoList, MESSAGE_CUSTOM_KEY } from './messageCustomMetadata.js';
import type { AssistantContentPart } from './modelMessageContent.js';
import { findPausedAssistantMessage } from './requiredActionInputs.js';
import {
  createEmptySessionSnapshot,
  previousTurnIdRecordFields,
  replaceSessionSnapshot,
  STREAM_SEGMENT_STATUS,
  streamSegmentStatus,
  type SessionSnapshot,
  type SessionTurnRecord,
} from './sessionSnapshot.js';
import { delayReconnect, isAbortError, STREAM_RECONNECT_MAX_ATTEMPTS } from './streamReconnect.js';
import { resumeTurnStream, streamTurnContent } from './streamTurn.js';
import { mapApprovalDecision, type RespondToToolApprovalOptions } from './toolApproval.js';
import { type RespondToToolResponseOptions } from './toolResponse.js';
import {
  createSubscribeReplayProgress,
  cursorFromTurnEvents,
  type TurnStreamUpdate,
  type TurnSubscribeCursor,
} from './turnStreamUpdate.js';

export interface UseTrueForgeAgentMessagesOptions {
  server: AgentChatServer;
  sessionId: string | undefined;
  /** When true the thread is the currently selected (main) thread. */
  isMain?: boolean | undefined;
  /** URL-selected session may load before the thread list marks it as main. */
  isInitialSession?: boolean | undefined;
  onError?: ((error: unknown) => void) | undefined;
  initializeSession?: () => Promise<{
    remoteId: string;
    externalId: string | undefined;
  }>;
  /** Maps a thread `remoteId` to the gateway session id used for turns. */
  resolveConversationSessionId?: (remoteId: string) => Promise<string>;
  /**
   * Optional per-turn headers for createTurn. Invoked once per `sendTurn` after
   * the session is resolved; return value is forwarded to `turn.execute`.
   */
  getTurnHeaders?: () => Promise<Record<string, string> | undefined>;
}

export interface SendTurnOptions {
  userMessage: UserMessageContent;
  previousTurnId?: string | null;
  /** Invoked only when the user turn fails before the gateway registers it. */
  onPreTurnFailure?: () => void;
  /**
   * When branching (edit/reset), the already-rewound history to send from.
   * Applied atomically with `pendingUser` so a stale React snapshot cannot
   * keep pre-branch turns while the new user message is appended.
   */
  branchFromSnapshot?: SessionSnapshot;
  /** Original history restored when a branch fails before turn.created. */
  branchRollbackSnapshot?: SessionSnapshot;
}

interface ActiveRun {
  promise: Promise<void>;
  transport: 'create' | 'subscribe';
  turnIdRef: { current: string };
}

interface QueuedSubscription {
  turnId: string;
  promise: Promise<void>;
}

interface StreamSequenceTrack {
  onSequenceNumber: (sequenceNumber: number) => void;
  onSubscribeCursor: (cursor: TurnSubscribeCursor) => void;
}

/** Live cursor wins. A refresh falls back to the last stored event for the turn. */
export function cursorForTurn(snapshot: SessionSnapshot, turnId: string): TurnSubscribeCursor | undefined {
  const active = snapshot.activeStream;
  if (active?.turnId === turnId && active.subscribeCursor !== undefined) {
    return active.subscribeCursor;
  }
  const history = snapshot.historyEvents;
  if (history === undefined) {
    return undefined;
  }
  const events = [];
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index];
    if (item?.turnId === turnId && 'id' in item.event && typeof item.event.id === 'string') {
      events.push(item.event);
    }
  }
  return cursorFromTurnEvents(events);
}

interface RunStreamReconnect {
  sessionId: string;
  /** False until the gateway registers the turn; reconnecting earlier could duplicate the user message. */
  gatewayTurnAccepted: { current: boolean };
}

interface RunStreamOptions {
  initiallyRunning: boolean;
  transport: ActiveRun['transport'];
  reconnect: RunStreamReconnect;
}

function buildUserTurnInput(content: UserMessageContent): TurnInputItem {
  return { type: EVENT_TYPE.USER_MESSAGE, content };
}

function cancelScheduledAnimationFrame(frame: number | null): void {
  if (frame != null) {
    cancelAnimationFrame(frame);
  }
}

/** How long a turn that history did not contain is left alone before a poll looks for it again. */
const MISSED_TURN_RETRY_MS = 30_000;

/** Copy a resolved parent onto a committed turn. Leave an existing parent in place. */
function committedParentFields(
  turn: { id: string; previousTurnId?: string | null },
  running: Turn | undefined,
): { previousTurnId: string | null } | undefined {
  if (turn.previousTurnId !== undefined || running?.id !== turn.id) {
    return undefined;
  }
  return previousTurnIdRecordFields(running.previousTurnId);
}

export function commitActiveStream(snapshot: SessionSnapshot): SessionSnapshot {
  const active = snapshot.activeStream;
  const terminalState = active?.update.turnState;
  if (
    active?.segmentStatus !== STREAM_SEGMENT_STATUS.TERMINAL ||
    terminalState == null ||
    terminalState.status === TURN_STATUS.RUNNING ||
    terminalState.status === TURN_STATUS.PAUSED
  ) {
    return snapshot;
  }

  const activeSandboxIdValue = active.update.metadata?.custom?.[MESSAGE_CUSTOM_KEY.SANDBOX_ID];
  const activeSandboxId = typeof activeSandboxIdValue === 'string' ? activeSandboxIdValue : undefined;

  const baseline = snapshot.groupRootBaseline ?? computeGroupRootBaseline(snapshot.turns);
  const rootModelMessageIds = rootModelMessageIdsSinceBaseline(snapshot.fold, baseline);

  const lastTurn = snapshot.turns.at(-1);
  if (lastTurn?.id === active.turnId) {
    return replaceSessionSnapshot(snapshot, {
      turns: snapshot.turns.map(turn =>
        turn.id === active.turnId
          ? {
              ...turn,
              state: terminalState,
              rootModelMessageIds,
              ...(activeSandboxId != null ? { sandboxId: activeSandboxId } : {}),
              ...(committedParentFields(turn, snapshot.runningTurn) ?? {}),
            }
          : turn,
      ),
      pendingUser: undefined,
      runningTurn: undefined,
      // Custom stream adapters may yield projected content without fold events.
      // Keep that completed projection until the next stream replaces it.
      ...(rootModelMessageIds.length > 0 ? { activeStream: undefined } : {}),
    });
  }

  const record: SessionTurnRecord = {
    id: active.turnId,
    createdAt: snapshot.pendingUser?.createdAt.toISOString() ?? new Date().toISOString(),
    state: terminalState,
    input: snapshot.pendingUser ? [buildUserTurnInput(snapshot.pendingUser.content)] : [],
    ...(snapshot.pendingUser ? { userText: userMessageContentToText(snapshot.pendingUser.content) } : {}),
    rootModelMessageIds,
    ...(activeSandboxId != null ? { sandboxId: activeSandboxId } : {}),
    ...(snapshot.runningTurn?.id === active.turnId
      ? (previousTurnIdRecordFields(snapshot.runningTurn.previousTurnId) ?? {})
      : {}),
  };

  return replaceSessionSnapshot(snapshot, {
    turns: [...snapshot.turns, record],
    pendingUser: undefined,
    runningTurn: undefined,
    ...(rootModelMessageIds.length > 0 ? { activeStream: undefined } : {}),
  });
}

/** Store a live stream update on the snapshot so projection paints it as the active turn. */
export function applyStreamUpdateToSnapshot({
  snapshot,
  turnId,
  update,
  subscribeCursor,
}: {
  snapshot: SessionSnapshot;
  turnId: string;
  update: TurnStreamUpdate;
  subscribeCursor: TurnSubscribeCursor | undefined;
}): SessionSnapshot {
  const turnState = update.turnState;
  const segmentStatus = streamSegmentStatus({ turnState });
  const runningTurn =
    snapshot.runningTurn?.id === turnId && turnState != null
      ? { ...snapshot.runningTurn, state: turnState }
      : snapshot.runningTurn;
  const custom = update.metadata?.custom;
  const mcpServers = custom?.[MESSAGE_CUSTOM_KEY.MCP_SERVERS];
  // Keep pending MCP auth only when this update still asks for it.
  // After the user continues, later content/approval updates must clear
  // it so the Connect/Continue prompt does not stick around.
  const pendingMcpAuth: McpAuthRequiredEvent | undefined =
    custom?.[MESSAGE_CUSTOM_KEY.PENDING_MCP_AUTH] === true && isMcpServerAuthInfoList(mcpServers)
      ? {
          type: EVENT_TYPE.MCP_AUTH_REQUIRED,
          id: 'live-mcp-auth',
          createdAt: new Date().toISOString(),
          threadId: null,
          mcpServers,
        }
      : undefined;
  const updateSequenceNumber =
    update.sequenceNumber ??
    (snapshot.activeStream?.turnId === turnId ? snapshot.activeStream.lastSequenceNumber : undefined);
  return replaceSessionSnapshot(snapshot, {
    activeStream: {
      turnId: turnId,
      update,
      segmentStatus,
      ...(updateSequenceNumber != null ? { lastSequenceNumber: updateSequenceNumber } : {}),
      ...(subscribeCursor != null ? { subscribeCursor } : {}),
    },
    pendingMcpAuth,
    ...(runningTurn != null ? { runningTurn } : {}),
    ...(turnState != null && turnState.status !== TURN_STATUS.PAUSED
      ? {
          requiredActions: {
            approvals: new Map(),
            toolResponses: new Map(),
          },
        }
      : {}),
  });
}

/** Keep the latest update, carrying forward a turn state the newer content-only update omitted. */
export function coalesceStreamUpdate(pending: TurnStreamUpdate | null, update: TurnStreamUpdate): TurnStreamUpdate {
  return update.turnState == null && pending?.turnState != null ? { ...update, turnState: pending.turnState } : update;
}

/** Keep each message's timestamp stable across re-projections. */
export function cachedCreatedAt({
  cache,
  messageId,
  fallback,
  replace,
}: {
  cache: Map<string, Date>;
  messageId: string;
  fallback: Date;
  replace: boolean;
}): Date {
  const existing = cache.get(messageId);
  if (existing != null && (!replace || existing.getTime() === fallback.getTime())) {
    return existing;
  }
  cache.set(messageId, fallback);
  return fallback;
}

function buildCancelledTurnState({
  completedAt,
  reason = TURN_CANCELLATION_REASON.CANCELLED_FOR_NEXT_TURN,
}: {
  completedAt: string;
  reason?: string;
}): TurnStateCancelled {
  return {
    status: TURN_STATUS.CANCELLED,
    reason,
    completedAt,
  };
}

function isIncompleteActiveStream(snapshot: SessionSnapshot): boolean {
  const active = snapshot.activeStream;
  if (active == null) {
    return false;
  }
  const terminalState = active.update.turnState;
  return (
    active.segmentStatus !== STREAM_SEGMENT_STATUS.TERMINAL ||
    terminalState == null ||
    terminalState.status === TURN_STATUS.RUNNING ||
    terminalState.status === TURN_STATUS.PAUSED
  );
}

/**
 * Custom stream adapters may yield projected content without fold events.
 * Materialize that content so a cancelled commit still projects after
 * `activeStream` is cleared for the next user turn.
 */
function materializeAbandonedStreamRootIds(options: {
  fold: SessionSnapshot['fold'];
  turnId: string;
  content: readonly AssistantContentPart[];
  existingRootIds: readonly string[];
}): string[] {
  if (options.existingRootIds.length > 0) {
    return [...options.existingRootIds];
  }
  if (options.content.length === 0) {
    return [];
  }

  const text = options.content
    .filter((part): part is Extract<AssistantContentPart, { type: 'text' }> => part.type === 'text')
    .map(part => part.text)
    .join('');
  const toolCalls = options.content
    .filter((part): part is Extract<AssistantContentPart, { type: 'tool-call' }> => part.type === 'tool-call')
    .map(part => ({
      id: part.toolCallId,
      type: 'function' as const,
      function: {
        name: part.toolName,
        arguments: part.argsText,
      },
    }));
  const modelId = `client-abandoned-${options.turnId}`;
  ingestTurnEvent(
    options.fold,
    {
      type: EVENT_TYPE.MODEL_MESSAGE,
      id: modelId,
      threadId: ROOT_THREAD_ID,
      createdAt: new Date().toISOString(),
      content: text.length > 0 ? text : null,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
    },
    options.turnId,
  );
  return [modelId];
}

/**
 * Force-commits an in-flight client turn (optimistic user and/or incomplete
 * stream) as cancelled so a superseding user send keeps that half-baked chat
 * in history. Does not call cancelSession — the backend supersedes on its own.
 */
function abandonInFlightClientTurn(
  snapshot: SessionSnapshot,
  reason: string = TURN_CANCELLATION_REASON.CANCELLED_FOR_NEXT_TURN,
): SessionSnapshot {
  const active = snapshot.activeStream;
  const hasIncompleteStream = isIncompleteActiveStream(snapshot);
  const hasPendingUser = snapshot.pendingUser != null;

  if (!hasIncompleteStream && !hasPendingUser) {
    return snapshot;
  }

  const completedAt = new Date().toISOString();
  const cancelledState = buildCancelledTurnState({ completedAt, reason });

  if (hasIncompleteStream && active != null) {
    const activeSandboxIdValue = active.update.metadata?.custom?.[MESSAGE_CUSTOM_KEY.SANDBOX_ID];
    const activeSandboxId = typeof activeSandboxIdValue === 'string' ? activeSandboxIdValue : undefined;
    const baseline = snapshot.groupRootBaseline ?? computeGroupRootBaseline(snapshot.turns);
    const rootModelMessageIds = materializeAbandonedStreamRootIds({
      fold: snapshot.fold,
      turnId: active.turnId,
      content: active.update.content,
      existingRootIds: rootModelMessageIdsSinceBaseline(snapshot.fold, baseline),
    });

    const lastTurn = snapshot.turns.at(-1);
    if (lastTurn?.id === active.turnId) {
      return replaceSessionSnapshot(snapshot, {
        turns: snapshot.turns.map(turn =>
          turn.id === active.turnId
            ? {
                ...turn,
                state: cancelledState,
                rootModelMessageIds,
                ...(activeSandboxId != null ? { sandboxId: activeSandboxId } : {}),
                ...(committedParentFields(turn, snapshot.runningTurn) ?? {}),
              }
            : turn,
        ),
        pendingUser: undefined,
        activeStream: undefined,
        runningTurn: undefined,
      });
    }

    const record: SessionTurnRecord = {
      id: active.turnId,
      createdAt: snapshot.pendingUser?.createdAt.toISOString() ?? completedAt,
      state: cancelledState,
      input: snapshot.pendingUser ? [buildUserTurnInput(snapshot.pendingUser.content)] : [],
      ...(snapshot.pendingUser ? { userText: userMessageContentToText(snapshot.pendingUser.content) } : {}),
      rootModelMessageIds,
      ...(activeSandboxId != null ? { sandboxId: activeSandboxId } : {}),
      ...(snapshot.runningTurn?.id === active.turnId
        ? (previousTurnIdRecordFields(snapshot.runningTurn.previousTurnId) ?? {})
        : {}),
    };

    return replaceSessionSnapshot(snapshot, {
      turns: [...snapshot.turns, record],
      pendingUser: undefined,
      activeStream: undefined,
      runningTurn: undefined,
    });
  }

  const pending = snapshot.pendingUser;
  if (pending == null) {
    return snapshot;
  }

  const record: SessionTurnRecord = {
    id: pending.turnId,
    createdAt: pending.createdAt.toISOString(),
    state: cancelledState,
    input: [buildUserTurnInput(pending.content)],
    userText: userMessageContentToText(pending.content),
    rootModelMessageIds: [],
  };

  return replaceSessionSnapshot(snapshot, {
    turns: [...snapshot.turns, record],
    pendingUser: undefined,
    activeStream: undefined,
    runningTurn: undefined,
  });
}

/**
 * cancelSession succeeded but no client stream delivered turn.done (missing
 * subscribe, or a reconnect that already detached). Mark the open tip cancelled
 * so projection stops treating the last assistant message as running — otherwise
 * clearing resumeUnavailable brings the activity loader back.
 *
 * Leave terminal activeStream leftovers alone: commitActiveStream may keep them
 * when the fold has no root model ids, and clearing them would drop the message.
 */
function finalizeLocallyCancelledTurn(snapshot: SessionSnapshot): SessionSnapshot {
  const running = snapshot.runningTurn;
  const hasOpenRunningTurn =
    running != null && (running.state.status === TURN_STATUS.RUNNING || running.state.status === TURN_STATUS.PAUSED);
  if (!hasOpenRunningTurn && !isIncompleteActiveStream(snapshot) && snapshot.pendingUser == null) {
    return snapshot;
  }

  const abandoned = abandonInFlightClientTurn(snapshot, 'client-cancelled');
  if (
    abandoned.runningTurn == null ||
    (abandoned.runningTurn.state.status !== TURN_STATUS.RUNNING &&
      abandoned.runningTurn.state.status !== TURN_STATUS.PAUSED)
  ) {
    return abandoned;
  }

  const openTurn = abandoned.runningTurn;
  const completedAt = new Date().toISOString();
  const cancelledState = buildCancelledTurnState({
    completedAt,
    reason: TURN_CANCELLATION_REASON.CLIENT_CANCELLED,
  });
  const tipIndex = abandoned.turns.findIndex(turn => turn.id === openTurn.id);
  if (tipIndex >= 0) {
    return replaceSessionSnapshot(abandoned, {
      turns: abandoned.turns.map((turn, index) => (index === tipIndex ? { ...turn, state: cancelledState } : turn)),
      runningTurn: undefined,
      activeStream: undefined,
      pendingUser: undefined,
    });
  }

  const userText = userMessageContentToText(extractTurnUserMessageContent(openTurn.input));
  const record: SessionTurnRecord = {
    id: openTurn.id,
    createdAt: openTurn.createdAt,
    state: cancelledState,
    input: openTurn.input ?? [],
    ...(userText.length > 0 ? { userText } : {}),
    rootModelMessageIds: [],
    ...(previousTurnIdRecordFields(openTurn.previousTurnId) ?? {}),
  };

  return replaceSessionSnapshot(abandoned, {
    turns: [...abandoned.turns, record],
    runningTurn: undefined,
    activeStream: undefined,
    pendingUser: undefined,
  });
}

/** Bounds the older-history page-ins a sandbox lookup may trigger. */
const MAX_SANDBOX_HISTORY_PAGE_INS = 20;

/**
 * sandboxId in effect as of `turnId`. An artifact can only come from a sandbox
 * created at or before its own turn, so scan records backward from that turn;
 * an unknown turn (e.g. projected only from the active stream) scans the whole
 * loaded window.
 */
function findSandboxIdInSnapshot(snapshot: SessionSnapshot, turnId: string): string | undefined {
  const active = snapshot.activeStream;
  if (active?.turnId === turnId) {
    const sandboxId = active.update.metadata?.custom?.[MESSAGE_CUSTOM_KEY.SANDBOX_ID];
    if (typeof sandboxId === 'string') {
      return sandboxId;
    }
  }
  const turns = snapshot.turns;
  const turnIndex = turns.findIndex(turn => turn.id === turnId);
  for (let i = turnIndex === -1 ? turns.length - 1 : turnIndex; i >= 0; i--) {
    const sandboxId = turns[i]?.sandboxId;
    if (sandboxId != null) {
      return sandboxId;
    }
  }
  return undefined;
}

async function resolveActiveSessionId(
  remoteId: string,
  resolveConversationSessionId?: (remoteId: string) => Promise<string>,
): Promise<string> {
  if (resolveConversationSessionId != null) {
    return resolveConversationSessionId(remoteId);
  }
  return remoteId;
}

function resolveTurnInput(snapshot: SessionSnapshot, turnId: string): TurnInputItem[] | undefined {
  const turnRecord = snapshot.turns.find(turn => turn.id === turnId);
  if (turnRecord?.input != null) {
    return turnRecord.input;
  }
  if (snapshot.pendingUser?.turnId === turnId) {
    return [{ type: EVENT_TYPE.USER_MESSAGE, content: snapshot.pendingUser.content }];
  }
  return undefined;
}

export function useTrueForgeAgentMessages({
  server,
  sessionId,
  isMain,
  isInitialSession,
  onError,
  initializeSession,
  resolveConversationSessionId,
  getTurnHeaders,
}: UseTrueForgeAgentMessagesOptions) {
  const [snapshot, setSnapshot] = useState<SessionSnapshot>(createEmptySessionSnapshot);
  const [isRunning, setIsRunning] = useState(false);
  // Existing sessions have history pending from the first render. Starting at
  // false causes consumers to briefly render an empty thread before the load
  // effect runs and flips this flag to true.
  const [isLoading, setIsLoading] = useState(sessionId != null && (isMain !== false || isInitialSession === true));
  const [isLoadingOlderHistory, setIsLoadingOlderHistory] = useState(false);
  const [loadRetryTrigger, setLoadRetryTrigger] = useState(0);
  const [resumeUnavailable, setResumeUnavailable] = useState(false);

  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  // Live session id — stale loadOlderHistory / resolveSandboxIdForTurn
  // closures compare against this so a post-switch iteration cannot merge
  // session A's pages onto session B's snapshot (generation alone is not
  // enough: a late call captures B's generation while still closed over A).
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const loadOlderInflightRef = useRef<Promise<void> | null>(null);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const resolveConversationSessionIdRef = useRef(resolveConversationSessionId);
  resolveConversationSessionIdRef.current = resolveConversationSessionId;
  const initializeSessionRef = useRef(initializeSession);
  initializeSessionRef.current = initializeSession;
  const getTurnHeadersRef = useRef(getTurnHeaders);
  getTurnHeadersRef.current = getTurnHeaders;

  const createdAtByMessageIdRef = useRef(new Map<string, Date>());
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRunRef = useRef<ActiveRun | null>(null);
  const queuedSubscriptionRef = useRef<QueuedSubscription | null>(null);
  // Mirrors `resumeUnavailable` for `cancel`, which reads it outside render.
  const resumeUnavailableRef = useRef(false);
  const runningTurnRef = useRef<Turn | undefined>(undefined);
  const actionSubmissionsRef = useRef(new Set<string>());
  const loadGenerationRef = useRef(0);
  // When the user returns to a session, we keep its transcript visible while it reloads, so the screen does not flash.
  // When the host swaps servers (e.g. an account switch), we clear it instead, because those messages belong to the
  // previous account and would stay visible even if the new server denies access.
  const loadedForRef = useRef<{ sessionId: string; server: AgentChatServer } | null>(null);
  const hasLoadedRef = useRef(false);
  const streamGenerationRef = useRef(0);
  // Bumped once a send has applied its message. An earlier failure must not
  // discard the in-flight load or cancel the painted tip.
  const sendEpochRef = useRef(0);
  const streamReconnectPendingRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const cancelInFlightRef = useRef<Promise<void> | null>(null);
  const lazilyCreatedSessionIdRef = useRef<string | undefined>(undefined);
  const initialLoadStartedForRef = useRef<string | undefined>(undefined);
  const skipInitialPromotionLoadForRef = useRef<string | undefined>(undefined);
  // Counted, not a flag: an edit runs sendTurn inside branchFromTurn, so a flag cleared by the
  // inner call would let the sync run while the outer call is still going.
  const clientTurnDepthRef = useRef(0);
  const loadInFlightRef = useRef(false);
  const syncInFlightRef = useRef(false);
  // A turn the server named but history did not contain, with when it was missed. Retrying it every
  // poll would reload forever, so it is skipped until the miss is old enough to retry.
  const missedTurnsRef = useRef(new Map<string, number>());

  /**
   * A turn is running that this server cannot stream. Nothing will deliver its
   * result to this client, so the UI shows a waiting state until the run is
   * cancelled or the session is reloaded.
   */
  const markResumeUnavailable = useCallback((value: boolean) => {
    resumeUnavailableRef.current = value;
    setResumeUnavailable(value);
  }, []);

  const updateSnapshot = useCallback((update: (previous: SessionSnapshot) => SessionSnapshot): SessionSnapshot => {
    const next = update(snapshotRef.current);
    snapshotRef.current = next;
    runningTurnRef.current = next.runningTurn;
    setSnapshot(next);
    return next;
  }, []);

  const projectOptions = useMemo(
    () => ({
      getCreatedAt: (messageId: string, fallback: Date, replace = false) =>
        cachedCreatedAt({ cache: createdAtByMessageIdRef.current, messageId, fallback, replace }),
    }),
    [],
  );

  const messages = useMemo(() => projectSessionMessages(snapshot, projectOptions), [snapshot, projectOptions]);
  const pendingApprovals = useMemo(() => collectPendingApprovals(messages, snapshot.fold), [messages, snapshot.fold]);
  // The fold mutates in place; `snapshot` changes identity on every ingest, which is what re-derives this.
  const lastUsedModel = useMemo(() => deriveLastUsedModel(snapshot.fold), [snapshot]);

  const runStream = useCallback(
    (
      createStream: (signal: AbortSignal, track: StreamSequenceTrack) => AsyncGenerator<TurnStreamUpdate>,
      /**
       * A mutable ref whose `.current` is the turn ID to use for
       * `activeStream.turnId`. Callers that capture the gateway turn ID
       * via `onTurnIdAvailable` update this ref in-place so that both the
       * pending-update flush and `commitActiveStream` always see the real
       * gateway ID rather than the locally-generated optimistic one.
       */
      turnIdRef: { current: string },
      options: RunStreamOptions,
    ): Promise<void> => {
      const streamGeneration = ++streamGenerationRef.current;
      abortControllerRef.current?.abort();
      const abortController = new AbortController();
      abortControllerRef.current = abortController;
      cancelRequestedRef.current = false;
      setIsRunning(options.initiallyRunning);
      // This stream's `finally` owns the running flag from here on.
      markResumeUnavailable(false);
      const run = (async () => {
        // Sub-agent turns can emit 100+ stream events per frame. Coalesce to one
        // setSnapshot per animation frame so assistant-ui does not remount the whole
        // message tree (UI hang). The buffer belongs to this stream only.
        let pendingStreamUpdate: TurnStreamUpdate | null = null;
        let streamUpdateRaf: number | null = null;
        let terminalErrorReported = false;
        // Live SSE dropped after the gateway accepted the turn, but this server
        // cannot subscribe. Keep the partial transcript running instead of
        // treating an empty reconnect as a successful completion.
        let leaveRunningWithoutStream = false;
        const activeAtStart = snapshotRef.current.activeStream;
        let lastSequenceNumber: number | undefined =
          activeAtStart?.turnId === turnIdRef.current ? activeAtStart.lastSequenceNumber : undefined;
        let subscribeCursor = cursorForTurn(snapshotRef.current, turnIdRef.current);
        let useSubscribe = false;
        let consecutiveFailures = 0;
        // Inclusive resume replays the message shell and every delta already seen.
        // Only a cursor delivered more times than on any earlier attempt counts as
        // progress, including when two message ids alternate. A stream that keeps
        // dying at the same replay position still exhausts the retry budget.
        const replayProgress = createSubscribeReplayProgress();

        const track: StreamSequenceTrack = {
          onSequenceNumber: sequenceNumber => {
            lastSequenceNumber = sequenceNumber;
            consecutiveFailures = 0;
          },
          onSubscribeCursor: cursor => {
            subscribeCursor = cursor;
            if (replayProgress.observe(cursor)) {
              consecutiveFailures = 0;
            }
          },
        };

        const flushPendingStreamUpdate = () => {
          streamUpdateRaf = null;
          const pending = pendingStreamUpdate;
          pendingStreamUpdate = null;
          if (pending == null || streamGeneration !== streamGenerationRef.current) {
            return;
          }
          const update = pending;
          const turnState = update.turnState;
          if (turnState != null) {
            setIsRunning(turnState.status === TURN_STATUS.RUNNING);
          }
          if (turnState?.status === TURN_STATUS.ERROR && !terminalErrorReported) {
            terminalErrorReported = true;
            onErrorRef.current?.(new Error(turnState.message));
          }
          updateSnapshot(prev =>
            applyStreamUpdateToSnapshot({ snapshot: prev, turnId: turnIdRef.current, update, subscribeCursor }),
          );
        };

        const applyStreamUpdate = (update: TurnStreamUpdate) => {
          if (update.sequenceNumber != null) {
            lastSequenceNumber = update.sequenceNumber;
            consecutiveFailures = 0;
          }
          pendingStreamUpdate = coalesceStreamUpdate(pendingStreamUpdate, update);
          streamUpdateRaf ??= requestAnimationFrame(flushPendingStreamUpdate);
        };

        const readStream = (signal: AbortSignal): AsyncGenerator<TurnStreamUpdate> => {
          replayProgress.beginAttempt();
          if (!useSubscribe) {
            return createStream(signal, track);
          }
          return resumeTurnStream(
            server,
            options.reconnect.sessionId,
            turnIdRef.current,
            snapshotRef.current.fold,
            signal,
            subscribeCursor,
            snapshotRef.current.groupRootBaseline,
            track.onSequenceNumber,
            track.onSubscribeCursor,
          );
        };

        try {
          while (streamGeneration === streamGenerationRef.current) {
            try {
              for await (const update of readStream(abortController.signal)) {
                if (streamGeneration !== streamGenerationRef.current) {
                  return;
                }
                applyStreamUpdate(update);
              }
              return;
            } catch (error) {
              if (isAbortError(error) || streamGeneration !== streamGenerationRef.current) {
                return;
              }
              // Cancel keeps consuming a healthy live SSE for turn.done. A
              // drop after cancelSession must not start subscribe-retry.
              if (cancelRequestedRef.current) {
                abortController.abort();
                return;
              }
              // resumeTurnStream returns an empty generator when subscribe is
              // missing; calling it would complete normally and clear isRunning
              // while the backend is still generating.
              if (server.subscribeToTurn == null) {
                if (options.reconnect.gatewayTurnAccepted.current) {
                  leaveRunningWithoutStream = true;
                  markResumeUnavailable(true);
                  setIsRunning(true);
                  return;
                }
                onErrorRef.current?.(error);
                throw error;
              }
              const canSubscribe = options.reconnect.gatewayTurnAccepted.current;
              if (!canSubscribe || consecutiveFailures >= STREAM_RECONNECT_MAX_ATTEMPTS) {
                onErrorRef.current?.(error);
                throw error;
              }
              consecutiveFailures += 1;
              useSubscribe = true;
              // Stay pending through delay and the subscribe attempt so
              // cancel aborts a reconnect SSE, not only the wait.
              streamReconnectPendingRef.current = true;
              try {
                await delayReconnect(abortController.signal);
              } catch (delayError) {
                if (isAbortError(delayError) || streamGeneration !== streamGenerationRef.current) {
                  return;
                }
                throw delayError;
              }
            }
          }
        } finally {
          streamReconnectPendingRef.current = false;
          cancelScheduledAnimationFrame(streamUpdateRaf);
          if (streamGeneration === streamGenerationRef.current) {
            flushPendingStreamUpdate();
            if (abortControllerRef.current === abortController) {
              abortControllerRef.current = null;
            }
            // Missing subscribe after an accepted turn: keep isRunning /
            // resumeUnavailable and the in-flight snapshot as-is.
            if (!leaveRunningWithoutStream) {
              if (abortController.signal.aborted) {
                updateSnapshot(prev => abandonInFlightClientTurn(prev));
              } else {
                updateSnapshot(prev => {
                  if (prev.activeStream == null) {
                    return prev;
                  }
                  const state = prev.activeStream.update.turnState;
                  const segmentStatus = streamSegmentStatus({ turnState: state, segmentEnded: true });
                  const marked = replaceSessionSnapshot(prev, {
                    activeStream: {
                      ...prev.activeStream,
                      segmentStatus,
                      ...(lastSequenceNumber != null ? { lastSequenceNumber } : {}),
                      ...(subscribeCursor != null ? { subscribeCursor } : {}),
                    },
                  });
                  return commitActiveStream(marked);
                });
              }
              setIsRunning(false);
            }
          }
        }
      })();

      const activeRun: ActiveRun = { promise: run, transport: options.transport, turnIdRef };
      activeRunRef.current = activeRun;
      void run
        .catch(() => undefined)
        .finally(() => {
          if (activeRunRef.current === activeRun) {
            activeRunRef.current = null;
          }
        });
      return run;
    },
    [markResumeUnavailable, server, updateSnapshot],
  );

  const resumeLoadedTurn = useCallback(
    (loadedSnapshot: SessionSnapshot, conversationSessionId: string) => {
      if (loadedSnapshot.runningTurn == null) {
        return;
      }
      const turn = loadedSnapshot.runningTurn;

      // subscribeToTurn is optional, so a server can leave us without
      // a reconnect path. The turn still runs on the backend: show the
      // loaded history as running and let the host explain the gap.
      if (server.subscribeToTurn == null) {
        setIsRunning(true);
        markResumeUnavailable(true);
        return;
      }

      void runStream(
        (signal, track) =>
          resumeTurnStream(
            server,
            conversationSessionId,
            turn.id,
            loadedSnapshot.fold,
            signal,
            cursorForTurn(loadedSnapshot, turn.id),
            loadedSnapshot.groupRootBaseline,
            track.onSequenceNumber,
            track.onSubscribeCursor,
          ),
        { current: turn.id },
        {
          initiallyRunning: turn.state.status === TURN_STATUS.RUNNING,
          transport: 'subscribe',
          reconnect: { sessionId: conversationSessionId, gatewayTurnAccepted: { current: true } },
        },
      ).catch(() => undefined);
    },
    [markResumeUnavailable, runStream, server],
  );

  const load = useCallback(async () => {
    // Reading the retry counter intentionally makes retryLoad recreate this callback.
    void loadRetryTrigger;
    if (sessionId == null) {
      // A sync or older-history page for the session being left can still be in flight; this makes it
      // drop its result instead of painting the old transcript onto the empty chat.
      ++loadGenerationRef.current;
      loadOlderInflightRef.current = null;
      setIsLoadingOlderHistory(false);
      createdAtByMessageIdRef.current = new Map();
      setSnapshot(createEmptySessionSnapshot());
      return;
    }

    // Allow the URL-selected session one early load before assistant-ui marks
    // it main. Suppress only that first promotion; later selections still reload.
    const isEarlyInitialLoad =
      isMain === false && isInitialSession === true && initialLoadStartedForRef.current !== sessionId;
    if (isMain === false) {
      if (!isEarlyInitialLoad) {
        return;
      }
      initialLoadStartedForRef.current = sessionId;
      skipInitialPromotionLoadForRef.current = sessionId;
    } else if (isMain === true && skipInitialPromotionLoadForRef.current === sessionId) {
      skipInitialPromotionLoadForRef.current = undefined;
      return;
    }
    if (isInitialSession === true) {
      initialLoadStartedForRef.current = sessionId;
    }

    // When we are loading a *different* session the user has navigated away
    // from the lazily-created one — clear the guard so navigating back to it
    // later triggers a proper reload instead of silently skipping.
    if (lazilyCreatedSessionIdRef.current != null && sessionId !== lazilyCreatedSessionIdRef.current) {
      lazilyCreatedSessionIdRef.current = undefined;
    }

    if (sessionId === lazilyCreatedSessionIdRef.current) {
      return;
    }

    const generation = ++loadGenerationRef.current;
    ++streamGenerationRef.current;
    const sendEpoch = sendEpochRef.current;
    loadInFlightRef.current = true;
    setIsRunning(false);
    markResumeUnavailable(false);
    abortControllerRef.current?.abort();
    loadOlderInflightRef.current = null;
    // If the session or the server differs from what was last loaded,
    // the on-screen transcript belongs to something else
    if (loadedForRef.current?.sessionId !== sessionId || loadedForRef.current.server !== server) {
      loadedForRef.current = { sessionId, server };
      hasLoadedRef.current = false;
      // Turn ids missed in the previous session say nothing about this one, and a turn that
      // was not persisted yet then must be retried when the user comes back.
      missedTurnsRef.current.clear();
    }
    // First open has nothing to show. A later visit keeps the transcript up while events refresh.
    if (!hasLoadedRef.current) {
      createdAtByMessageIdRef.current = new Map();
      setSnapshot(createEmptySessionSnapshot());
      setIsLoading(true);
    }
    setIsLoadingOlderHistory(false);

    try {
      const conversationSessionId = await resolveActiveSessionId(sessionId, resolveConversationSessionIdRef.current);
      const loadedSnapshot = await loadSessionSnapshot(server, conversationSessionId, snap => {
        if (generation !== loadGenerationRef.current) {
          return;
        }
        // The events window is paintable before getTurn confirms the tip.
        hasLoadedRef.current = true;
        setSnapshot(snap);
        setIsLoading(false);
      });
      if (generation !== loadGenerationRef.current || sendEpoch !== sendEpochRef.current) {
        // A send applied its message while getTurn was in flight. Applying this
        // snapshot would drop that message and resume the old tip.
        return;
      }

      createdAtByMessageIdRef.current = new Map();
      hasLoadedRef.current = true;
      // The subscribe below can finish before React re-renders. Its commit reads
      // snapshotRef, so the ref has to hold this snapshot now, not after paint.
      snapshotRef.current = loadedSnapshot;
      setSnapshot(loadedSnapshot);
      runningTurnRef.current = loadedSnapshot.runningTurn;

      // History (and any seeded pendingUser for the in-flight turn) is
      // ready — clear loading before resuming. Awaiting the subscribe
      // stream here previously kept isLoading true for the entire
      // backend run, so reconnect UIs stayed on shimmers even though
      // subscribe was already live.
      setIsLoading(false);
      resumeLoadedTurn(loadedSnapshot, conversationSessionId);
    } catch (error) {
      if (generation === loadGenerationRef.current) {
        if (isEarlyInitialLoad) {
          // Allow retryLoad while still backgrounded (before isMain promotion).
          initialLoadStartedForRef.current = undefined;
          skipInitialPromotionLoadForRef.current = undefined;
        }
        onErrorRef.current?.(error);
      }
      throw error;
    } finally {
      if (generation === loadGenerationRef.current) {
        loadInFlightRef.current = false;
        setIsLoading(false);
      }
    }
  }, [server, sessionId, loadRetryTrigger, isMain, isInitialSession, markResumeUnavailable, resumeLoadedTurn]);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  /**
   * Pulls in a turn this client did not start, such as a Slack reply on a
   * self-subscribed thread. Unlike `load`, this leaves the visible transcript
   * up, stays quiet on failure, and does nothing while a send or load is in
   * flight — a reload would cancel a send that has not reached the gateway yet.
   */
  const syncLatestTurn = useCallback(
    async (turnId: string, status: TurnStatus) => {
      const activeSessionId = sessionIdRef.current ?? lazilyCreatedSessionIdRef.current;
      if (activeSessionId == null || isMain === false) {
        return;
      }
      if (syncInFlightRef.current || loadInFlightRef.current || clientTurnDepthRef.current > 0) {
        return;
      }
      if (activeRunRef.current != null) {
        return;
      }
      const current = snapshotRef.current;
      if (current.pendingUser != null) {
        return;
      }
      // Same turn id with a different status means it moved on without this client
      // (approved in another tab, or its stream dropped), so it is reloaded too.
      const shownTurn =
        current.runningTurn?.id === turnId ? current.runningTurn : current.turns.find(turn => turn.id === turnId);
      if (shownTurn != null ? shownTurn.state.status === status : current.runningTurn != null) {
        return;
      }
      const missedAt = missedTurnsRef.current.get(turnId);
      if (shownTurn == null && missedAt !== undefined && Date.now() - missedAt < MISSED_TURN_RETRY_MS) {
        return;
      }

      syncInFlightRef.current = true;
      const generation = loadGenerationRef.current;
      const sendEpoch = sendEpochRef.current;
      try {
        const conversationSessionId = await resolveActiveSessionId(
          activeSessionId,
          resolveConversationSessionIdRef.current,
        );
        // A send can start while the session id is being resolved.
        if (clientTurnDepthRef.current > 0 || sendEpoch !== sendEpochRef.current) {
          return;
        }
        const loadedSnapshot = await loadSessionSnapshot(server, conversationSessionId);
        if (
          generation !== loadGenerationRef.current ||
          sendEpoch !== sendEpochRef.current ||
          clientTurnDepthRef.current > 0 ||
          (sessionIdRef.current != null &&
            sessionIdRef.current !== activeSessionId &&
            sessionIdRef.current !== conversationSessionId)
        ) {
          return;
        }

        const found =
          loadedSnapshot.turns.some(turn => turn.id === turnId) || loadedSnapshot.runningTurn?.id === turnId;
        if (!found) {
          missedTurnsRef.current.set(turnId, Date.now());
          return;
        }

        // An older-history page that started before this sync was built on the pre-sync snapshot, so it
        // must not land afterwards and drop the turn this sync just added.
        ++loadGenerationRef.current;
        loadOlderInflightRef.current = null;
        setIsLoadingOlderHistory(false);
        createdAtByMessageIdRef.current = new Map();
        hasLoadedRef.current = true;
        snapshotRef.current = loadedSnapshot;
        runningTurnRef.current = loadedSnapshot.runningTurn;
        setSnapshot(loadedSnapshot);
        resumeLoadedTurn(loadedSnapshot, conversationSessionId);
      } catch {
        // A background poll must not surface an error or wipe the transcript.
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [isMain, resumeLoadedTurn, server],
  );

  const sendTurn = useCallback(
    async (options: SendTurnOptions) => {
      clientTurnDepthRef.current += 1;
      try {
        // A turn.created event means the gateway registered the user message.
        // Errors after that point must keep the message in chat.
        const gatewayTurnAccepted = { current: false };
        let pendingUserWasSet = false;
        let runStreamStarted = false;
        let pendingUserTurnId: string | undefined;

        // Invalidate the prior client stream before any await so a buffered RAF
        // cannot restore stale activeStream after the optimistic user message.
        const sendGeneration = ++streamGenerationRef.current;
        abortControllerRef.current?.abort();

        // Put back on a pre-turn.created failure so a paused tip is not left cancelled
        // while the server turn is still waiting for an answer.
        let restoreSnapshot: SessionSnapshot | undefined = options.branchRollbackSnapshot;

        const applyRestoredSnapshot = (restored: SessionSnapshot) => {
          snapshotRef.current = restored;
          runningTurnRef.current = restored.runningTurn;
          setSnapshot(restored);
          setIsRunning(restored.runningTurn?.state.status === TURN_STATUS.RUNNING);
        };

        try {
          let activeSessionId = sessionId;
          if (activeSessionId == null) {
            if (initializeSessionRef.current == null) {
              throw new Error('Cannot send a turn without an active session.');
            }
            const { remoteId } = await initializeSessionRef.current();
            activeSessionId = remoteId;
            lazilyCreatedSessionIdRef.current = remoteId;
          }

          const conversationSessionId = await resolveActiveSessionId(
            activeSessionId,
            resolveConversationSessionIdRef.current,
          );
          const turnHeaders = await getTurnHeadersRef.current?.();
          if (sendGeneration !== streamGenerationRef.current) {
            return;
          }
          const streamHeaders = turnHeaders != null ? { headers: turnHeaders } : {};
          const turnId = crypto.randomUUID();
          // First turns must send previousTurnId: "none".
          const isFirstTurnInSession =
            options.previousTurnId === undefined &&
            snapshotRef.current.turns.length === 0 &&
            snapshotRef.current.pendingUser == null &&
            snapshotRef.current.activeStream == null;

          // Mutable ref so runStream always reads the latest ID. The local
          // placeholder is replaced with the gateway-assigned ID once the first
          // SSE event arrives.
          const turnIdRef: { current: string } = { current: turnId };

          const handleGatewayTurnId = (gatewayTurnId: string, eventPreviousTurnId?: string | null) => {
            const oldId = turnIdRef.current;
            gatewayTurnAccepted.current = true;
            turnIdRef.current = gatewayTurnId;
            const registerRunningTurn = (prev: SessionSnapshot): SessionSnapshot => {
              const pendingUser = prev.pendingUser?.turnId === oldId ? prev.pendingUser : undefined;
              const runningTurn: Turn = {
                id: gatewayTurnId,
                sessionId: conversationSessionId,
                previousTurnId:
                  eventPreviousTurnId !== undefined
                    ? eventPreviousTurnId
                    : (options.previousTurnId ?? (isFirstTurnInSession ? 'none' : 'auto')),
                input: [{ type: EVENT_TYPE.USER_MESSAGE, content: options.userMessage }],
                state: { status: TURN_STATUS.RUNNING },
                createdAt: pendingUser?.createdAt.toISOString() ?? new Date().toISOString(),
              };
              return replaceSessionSnapshot(prev, {
                runningTurn,
                ...(pendingUser != null
                  ? {
                      pendingUser: {
                        ...pendingUser,
                        turnId: gatewayTurnId,
                      },
                    }
                  : {}),
              });
            };
            snapshotRef.current = registerRunningTurn(snapshotRef.current);
            runningTurnRef.current = snapshotRef.current.runningTurn;
            setSnapshot(snapshotRef.current);
          };

          const branchBase = options.branchFromSnapshot;

          let groupRootBaseline: readonly string[] | undefined;

          if (branchBase != null) {
            // Atomic apply: never merge pendingUser onto a stale React `prev`
            // that still holds pre-branch turns (edit would show old + new).
            // Commit any completed stream, then abandon incomplete in-flight chat
            // into history before the new optimistic user message.
            const abandoned = abandonInFlightClientTurn(commitActiveStream(branchBase));
            const rootBucket = abandoned.fold.threads.get(ROOT_THREAD_ID);
            groupRootBaseline = [...(rootBucket?.modelMessageIds ?? [])];
            const nextSnapshot = replaceSessionSnapshot(abandoned, {
              pendingUser: {
                turnId,
                content: options.userMessage,
                createdAt: new Date(),
              },
              activeStream: undefined,
              runningTurn: undefined,
              groupRootBaseline,
              requiredActions: {
                approvals: new Map(),
                toolResponses: new Map(),
              },
            });
            snapshotRef.current = nextSnapshot;
            setSnapshot(nextSnapshot);
            pendingUserWasSet = true;
            pendingUserTurnId = turnId;
          } else {
            // Capture before abandon so createTurn failure can restore a paused tip.
            restoreSnapshot = snapshotRef.current;
            const abandoned = abandonInFlightClientTurn(commitActiveStream(snapshotRef.current));
            const rootBucket = abandoned.fold.threads.get(ROOT_THREAD_ID);
            groupRootBaseline = [...(rootBucket?.modelMessageIds ?? [])];
            const next = replaceSessionSnapshot(abandoned, {
              pendingUser: {
                turnId,
                content: options.userMessage,
                createdAt: new Date(),
              },
              activeStream: undefined,
              runningTurn: undefined,
              groupRootBaseline,
              // Drop staged pause answers so they cannot resume behind this turn.
              requiredActions: {
                approvals: new Map(),
                toolResponses: new Map(),
              },
            });
            snapshotRef.current = next;
            setSnapshot(next);
            pendingUserWasSet = true;
            pendingUserTurnId = turnId;
          }

          // The message is on the snapshot. A load still awaiting getTurn must
          // leave this send in place. Failures before this point do not count.
          ++sendEpochRef.current;
          runStreamStarted = true;
          await runStream(
            (signal, track) =>
              streamTurnContent(
                server,
                conversationSessionId,
                snapshotRef.current.fold,
                {
                  userMessage: options.userMessage,
                  ...(options.previousTurnId !== undefined
                    ? { previousTurnId: options.previousTurnId ?? 'none' }
                    : isFirstTurnInSession
                      ? { previousTurnId: 'none' }
                      : {}),
                  ...streamHeaders,
                },
                signal,
                groupRootBaseline,
                handleGatewayTurnId,
                track.onSequenceNumber,
                track.onSubscribeCursor,
              ),
            turnIdRef,
            {
              initiallyRunning: true,
              transport: 'create',
              reconnect: { sessionId: conversationSessionId, gatewayTurnAccepted },
            },
          );
        } catch (error) {
          if (!runStreamStarted && sendGeneration !== streamGenerationRef.current) {
            return;
          }
          if (!gatewayTurnAccepted.current) {
            const branchRollbackSnapshot = options.branchRollbackSnapshot;
            const canRestoreBranch =
              branchRollbackSnapshot != null &&
              (snapshotRef.current === options.branchFromSnapshot ||
                snapshotRef.current.pendingUser?.turnId === pendingUserTurnId);
            if (canRestoreBranch) {
              applyRestoredSnapshot(branchRollbackSnapshot);
            } else if (pendingUserWasSet && restoreSnapshot != null) {
              applyRestoredSnapshot(restoreSnapshot);
            }
            options.onPreTurnFailure?.();
          }
          if (!runStreamStarted) {
            // A supersede already aborted the live stream. A send that fails
            // before it installs a message must not cancel the painted open tip.
            if (abortControllerRef.current?.signal.aborted) {
              abortControllerRef.current = null;
            }
            setIsRunning(snapshotRef.current.runningTurn?.state.status === TURN_STATUS.RUNNING);
            onErrorRef.current?.(error);
          }
          throw error;
        }
      } finally {
        clientTurnDepthRef.current -= 1;
      }
    },
    [server, runStream, sessionId],
  );

  const ensureTurnSubscription = useCallback(
    ({ conversationSessionId, turnId }: { conversationSessionId: string; turnId: string }): Promise<void> => {
      // Same gap as load/resumeRun: an empty resumeTurnStream would complete
      // normally and clear isRunning while the backend is still generating.
      if (server.subscribeToTurn == null) {
        markResumeUnavailable(true);
        if (snapshotRef.current.runningTurn != null) {
          setIsRunning(true);
        }
        return Promise.resolve();
      }

      const startSubscription = () => {
        // Subscribe first so either valid server ordering (subscribe-before-send
        // or a concurrently arriving POST) cannot leave a replay gap.
        void runStream(
          (signal, track) =>
            resumeTurnStream(
              server,
              conversationSessionId,
              turnId,
              snapshotRef.current.fold,
              signal,
              cursorForTurn(snapshotRef.current, turnId),
              snapshotRef.current.groupRootBaseline,
              track.onSequenceNumber,
              track.onSubscribeCursor,
            ),
          { current: turnId },
          {
            initiallyRunning: false,
            transport: 'subscribe',
            reconnect: { sessionId: conversationSessionId, gatewayTurnAccepted: { current: true } },
          },
        ).catch(() => undefined);
      };

      const currentRun = activeRunRef.current;
      if (currentRun == null) {
        startSubscription();
        return Promise.resolve();
      }

      const currentIsSameTurn = currentRun.turnIdRef.current === turnId;
      const currentIsLive = currentIsSameTurn && currentRun.transport === 'subscribe';
      if (currentIsLive) {
        return Promise.resolve();
      }

      const queued = queuedSubscriptionRef.current;
      if (queued?.turnId === turnId) {
        return queued.promise;
      }

      const promise = (async () => {
        await currentRun.promise.catch(() => undefined);
        await Promise.resolve();
        const latestTurn = snapshotRef.current.runningTurn;
        if (
          activeRunRef.current == null &&
          latestTurn?.id === turnId &&
          (latestTurn.state.status === TURN_STATUS.RUNNING || latestTurn.state.status === TURN_STATUS.PAUSED)
        ) {
          startSubscription();
        }
      })();
      const queuedSubscription: QueuedSubscription = { turnId, promise };
      queuedSubscriptionRef.current = queuedSubscription;
      void promise.finally(() => {
        if (queuedSubscriptionRef.current === queuedSubscription) {
          queuedSubscriptionRef.current = null;
        }
      });
      return promise;
    },
    [markResumeUnavailable, runStream, server],
  );

  const cancel = useCallback(async () => {
    if (cancelInFlightRef.current != null) {
      await cancelInFlightRef.current;
      return;
    }

    const run = (async () => {
      // A turn can start before the thread list publishes `remoteId`, and that
      // run still has a backend session to stop.
      const activeSessionId = sessionId ?? lazilyCreatedSessionIdRef.current;
      if (activeSessionId == null) {
        abortControllerRef.current?.abort();
        return;
      }
      const conversationSessionId = await resolveActiveSessionId(
        activeSessionId,
        resolveConversationSessionIdRef.current,
      );
      const runningTurn = snapshotRef.current.runningTurn;
      if (runningTurn?.state.status === TURN_STATUS.PAUSED) {
        await ensureTurnSubscription({ conversationSessionId, turnId: runningTurn.id });
      }
      cancelRequestedRef.current = true;
      // Drain a healthy live SSE for the cancelled turn.done. Abort a pending
      // reconnect so cancel cannot start or keep a new subscribe after the live
      // stream dropped.
      if (streamReconnectPendingRef.current) {
        abortControllerRef.current?.abort();
      }
      try {
        // Cancellation remains server-authoritative. The attached subscription
        // delivers the cancelled turn.done for both running and paused turns.
        await server.cancelSession({ sessionId: conversationSessionId });
      } catch (error) {
        onErrorRef.current?.(error);
        throw error;
      }
      await activeRunRef.current?.promise.catch(() => undefined);
      // No attached stream delivered turn.done (resumeUnavailable / detached
      // reconnect). Finalize locally so the tip is not left status:running —
      // clearing resumeUnavailable would otherwise bring the activity loader back.
      updateSnapshot(finalizeLocallyCancelledTurn);
      markResumeUnavailable(false);
      setIsRunning(false);
    })();

    cancelInFlightRef.current = run;
    try {
      await run;
    } finally {
      if (cancelInFlightRef.current === run) {
        cancelInFlightRef.current = null;
      }
    }
  }, [ensureTurnSubscription, markResumeUnavailable, server, sessionId, updateSnapshot]);

  const submitTurnEvents = useCallback(
    async ({
      events,
      submissionId,
      optimisticSnapshot,
    }: {
      events: TurnInboundEventItem[];
      submissionId: string;
      optimisticSnapshot: SessionSnapshot;
    }): Promise<boolean> => {
      if (actionSubmissionsRef.current.has(submissionId)) {
        return false;
      }
      const activeSessionId = sessionId ?? lazilyCreatedSessionIdRef.current;
      const active = snapshotRef.current.activeStream;
      const runningTurn = snapshotRef.current.runningTurn;
      const turnId = active?.turnId ?? runningTurn?.id;
      if (activeSessionId == null || turnId == null) {
        throw new Error('Cannot send a required-action event without an active turn.');
      }

      // A policy event names no tool call, so a failed policy send puts the
      // overlay back to these pre-submit values.
      const priorApprovals = new Map(snapshotRef.current.requiredActions.approvals);
      actionSubmissionsRef.current.add(submissionId);
      snapshotRef.current = optimisticSnapshot;
      setSnapshot(optimisticSnapshot);
      try {
        const conversationSessionId = await resolveActiveSessionId(
          activeSessionId,
          resolveConversationSessionIdRef.current,
        );
        void ensureTurnSubscription({ conversationSessionId, turnId });
        const created = await server.sendTurnEvents({
          sessionId: conversationSessionId,
          turnId,
          events,
        });
        updateSnapshot(previous => {
          for (const persisted of created) {
            ingestTurnEvent(previous.fold, persisted, turnId);
          }
          // Keep the optimistic overlay through partial pauses. Some custom
          // hosts return persisted user events before replaying the source
          // model message into the fold; the server's running update is the
          // authoritative point where every resolved overlay can be cleared.
          return replaceSessionSnapshot(previous, {});
        });
        return true;
      } catch (error) {
        updateSnapshot(previous => {
          const approvals = new Map(previous.requiredActions.approvals);
          const toolResponses = new Map(previous.requiredActions.toolResponses);
          for (const event of events) {
            if (event.type === EVENT_TYPE.USER_TOOL_APPROVAL) {
              approvals.delete(event.toolCallId);
            } else if (event.type === EVENT_TYPE.USER_TOOL_RESPONSE) {
              toolResponses.delete(event.toolCallId);
            } else if (event.type === EVENT_TYPE.USER_TOOL_APPROVAL_POLICY) {
              for (const toolCallId of optimisticSnapshot.requiredActions.approvals.keys()) {
                const prior = priorApprovals.get(toolCallId);
                if (prior !== undefined) {
                  approvals.set(toolCallId, prior);
                } else {
                  approvals.delete(toolCallId);
                }
              }
            }
          }
          return replaceSessionSnapshot(previous, {
            requiredActions: { approvals, toolResponses },
          });
        });
        onErrorRef.current?.(error);
        throw error;
      } finally {
        actionSubmissionsRef.current.delete(submissionId);
      }
    },
    [ensureTurnSubscription, server, sessionId, updateSnapshot],
  );

  const respondToToolApproval = useCallback(
    async (response: RespondToToolApprovalOptions): Promise<void> => {
      const previous = snapshotRef.current;
      const pending = collectPendingApprovals(projectSessionMessages(previous, projectOptions)).find(
        item => item.approvalId === response.approvalId,
      );
      if (pending == null) {
        throw new Error(`Pending approval not found: ${response.approvalId}`);
      }
      // allow session and for allow 1o min need to send policy only
      // For allow once need to send approval
      // For deny need to send approval and reason
      const events: TurnInboundEventItem[] = [];
      const approvals = new Map(previous.requiredActions.approvals);
      if (response.policy != null) {
        const target = resolveToolApprovalPolicyTarget({
          state: previous.fold,
          threadId: pending.threadId,
          toolCallId: response.approvalId,
        });
        if (target != null) {
          const policyEvent: UserToolApprovalPolicyInputEvent = {
            type: EVENT_TYPE.USER_TOOL_APPROVAL_POLICY,
            policies: [{ ...target, policy: response.policy }],
          };
          events.push(policyEvent);
        }
      }
      if (events.length === 0) {
        const event: UserToolApprovalInputEvent = {
          type: EVENT_TYPE.USER_TOOL_APPROVAL,
          threadId: pending.threadId,
          toolCallId: response.approvalId,
          approval: mapApprovalDecision(response.approved, response.reason),
        };
        events.push(event);
      }
      approvals.set(response.approvalId, {
        approved: response.approved,
        ...(response.reason != null ? { reason: response.reason } : {}),
      });
      await submitTurnEvents({
        events,
        submissionId: `approval:${response.approvalId}`,
        optimisticSnapshot: replaceSessionSnapshot(previous, {
          requiredActions: { ...previous.requiredActions, approvals },
        }),
      });
    },
    [projectOptions, submitTurnEvents],
  );

  const respondToToolResponse = useCallback(
    async (response: RespondToToolResponseOptions): Promise<void> => {
      const previous = snapshotRef.current;
      const pending = collectPendingToolResponses(projectSessionMessages(previous, projectOptions)).find(
        item => item.toolCallId === response.toolCallId,
      );
      if (pending == null) {
        throw new Error(`Pending tool response not found: ${response.toolCallId}`);
      }
      const event: UserToolResponseInputEvent = {
        type: EVENT_TYPE.USER_TOOL_RESPONSE,
        threadId: pending.threadId,
        toolCallId: response.toolCallId,
        content: response.content,
      };
      const toolResponses = new Map(previous.requiredActions.toolResponses);
      toolResponses.set(response.toolCallId, { content: response.content });
      await submitTurnEvents({
        events: [event],
        submissionId: `response:${response.toolCallId}`,
        optimisticSnapshot: replaceSessionSnapshot(previous, {
          requiredActions: { ...previous.requiredActions, toolResponses },
        }),
      });
    },
    [projectOptions, submitTurnEvents],
  );

  const continueMcpAuth = useCallback(async (): Promise<void> => {
    const event: UserMcpAuthContinueInputEvent = { type: EVENT_TYPE.USER_MCP_AUTH_CONTINUE };
    // Leave Connect up until the request succeeds. A duplicate click while this
    // submission is in flight returns false and must not clear the prompt.
    const accepted = await submitTurnEvents({
      events: [event],
      submissionId: 'mcp-auth-continue',
      optimisticSnapshot: snapshotRef.current,
    });
    if (!accepted) {
      return;
    }
    const next = updateSnapshot(withOptimisticMcpAuthContinue);
    // Working... needs thread isRunning as well as message status:running.
    if (next.runningTurn?.state.status === TURN_STATUS.RUNNING) {
      setIsRunning(true);
    }
  }, [submitTurnEvents, updateSnapshot]);

  const resumeRun = useCallback(async () => {
    const turn = runningTurnRef.current;
    if (turn == null) {
      return;
    }
    if (server.subscribeToTurn == null) {
      markResumeUnavailable(true);
      return;
    }
    const resumeSessionId = turn.sessionId !== '' ? turn.sessionId : sessionId;
    if (resumeSessionId == null) {
      return;
    }
    await runStream(
      (signal, track) =>
        resumeTurnStream(
          server,
          resumeSessionId,
          turn.id,
          snapshotRef.current.fold,
          signal,
          cursorForTurn(snapshotRef.current, turn.id),
          snapshotRef.current.groupRootBaseline,
          track.onSequenceNumber,
          track.onSubscribeCursor,
        ),
      { current: turn.id },
      {
        initiallyRunning: turn.state.status === TURN_STATUS.RUNNING,
        transport: 'subscribe',
        reconnect: { sessionId: resumeSessionId, gatewayTurnAccepted: { current: true } },
      },
    );
  }, [markResumeUnavailable, runStream, server, sessionId]);

  const branchFromTurn = useCallback(
    async (turnId: string, userMessage: UserMessageContent) => {
      clientTurnDepthRef.current += 1;
      try {
        let committed: SessionSnapshot;
        let previousTurnId: string;
        let rewound: SessionSnapshot;
        try {
          const activeSessionId = sessionId;
          if (activeSessionId == null) {
            throw new Error('Cannot branch from a turn without an active session.');
          }

          const conversationSessionId = await resolveActiveSessionId(
            activeSessionId,
            resolveConversationSessionIdRef.current,
          );
          committed = commitActiveStream(snapshotRef.current);
          const localRewind = rewindLoadedSnapshotThroughTurn(committed, turnId);
          if (localRewind != null) {
            previousTurnId = localRewind.previousTurnId;
            rewound = localRewind.snapshot;
          } else {
            // Parent is not in memory. A loaded retried turn already carries its
            // parent id, so getTurn only runs when that record is missing. The server
            // walk follows parent links, so list order cannot be used in its place.
            const loadedParent = loadedRetriedTurnParent(committed, turnId);
            previousTurnId =
              loadedParent === undefined
                ? await resolveGatewayBranchPreviousTurnIdForTurn(server, conversationSessionId, turnId)
                : (loadedParent ?? 'none');
            rewound = await buildSnapshotThroughTurn(
              server,
              conversationSessionId,
              previousTurnId === 'none' ? null : previousTurnId,
            );
            committed = commitActiveStream(snapshotRef.current);
          }
          // The server supersedes the open turn when the branch is created; only
          // detach the client stream so its late updates cannot overwrite the rewind.
          ++streamGenerationRef.current;
          abortControllerRef.current?.abort();
          createdAtByMessageIdRef.current = new Map();
          // Keep the ref aligned before awaiting sendTurn so any intermediate
          // reads (and the atomic pendingUser apply) see the rewound history.
          snapshotRef.current = rewound;
          setSnapshot(rewound);
        } catch (error) {
          // Setup failures never reach sendTurn/runStream reporting.
          onErrorRef.current?.(error);
          throw error;
        }

        // sendTurn/runStream own error reporting for the turn itself.
        await sendTurn({
          userMessage,
          previousTurnId,
          branchFromSnapshot: rewound,
          branchRollbackSnapshot: committed,
        });
      } finally {
        clientTurnDepthRef.current -= 1;
      }
    },
    [server, sendTurn, sessionId],
  );

  const resetFromTurn = useCallback(
    async (turnId: string) => {
      const committed = commitActiveStream(snapshotRef.current);
      const originalInput = resolveTurnInput(committed, turnId);
      if (originalInput == null) {
        const error = new Error(`Turn ${turnId} not found in session snapshot`);
        onErrorRef.current?.(error);
        throw error;
      }
      const userMessage = extractTurnUserMessageContent(originalInput);
      await branchFromTurn(turnId, userMessage);
    },
    [branchFromTurn],
  );

  const editFromTurn = useCallback(
    async (turnId: string, editedText: string) => {
      const committed = commitActiveStream(snapshotRef.current);
      const originalInput = resolveTurnInput(committed, turnId);
      if (originalInput == null) {
        const error = new Error(`Turn ${turnId} not found in session snapshot`);
        onErrorRef.current?.(error);
        throw error;
      }
      const userMessage = buildEditedUserMessageContent(editedText, originalInput);
      await branchFromTurn(turnId, userMessage);
    },
    [branchFromTurn],
  );

  const retryLoad = useCallback(() => {
    setLoadRetryTrigger(n => n + 1);
  }, []);

  const hasOlderHistory = snapshot.historyPagination?.hasOlder === true;

  const loadOlderHistory = useCallback(async () => {
    if (sessionId == null || isMain === false) {
      return;
    }
    const requestedSessionId = sessionId;
    // Stale closure from a prior session — do not touch the live snapshot.
    if (sessionIdRef.current !== requestedSessionId) {
      return;
    }
    if (loadOlderInflightRef.current != null) {
      return loadOlderInflightRef.current;
    }

    const current = snapshotRef.current;
    if (current.historyPagination?.hasOlder !== true) {
      return;
    }
    if (current.historyPagination.olderPageToken == null) {
      return;
    }

    const generation = loadGenerationRef.current;
    setIsLoadingOlderHistory(true);

    const run = (async () => {
      const stillCurrent = () =>
        generation === loadGenerationRef.current && sessionIdRef.current === requestedSessionId;
      try {
        const conversationSessionId = await resolveActiveSessionId(
          requestedSessionId,
          resolveConversationSessionIdRef.current,
        );
        if (!stillCurrent()) {
          return;
        }
        const next = await prependOlderSessionHistory(server, conversationSessionId, snapshotRef.current);
        if (!stillCurrent()) {
          return;
        }
        // Keep the ref in sync before the next render so awaiting
        // callers (e.g. resolveSandboxIdForTurn) see the merged history.
        snapshotRef.current = next;
        setSnapshot(next);
      } catch (error) {
        if (stillCurrent()) {
          onErrorRef.current?.(error);
        }
        throw error;
      } finally {
        if (stillCurrent()) {
          setIsLoadingOlderHistory(false);
        }
        loadOlderInflightRef.current = null;
      }
    })();

    loadOlderInflightRef.current = run;
    return run;
  }, [server, isMain, sessionId]);

  /**
   * Resolves the sandbox that was current as of `turnId`, paging in older
   * history when the `sandbox.created` reference predates the loaded window
   * (deriving it from loaded messages alone caused spurious "No sandbox is
   * available yet" failures on long sessions).
   */
  const resolveSandboxIdForTurn = useCallback(
    async (turnId: string): Promise<string | undefined> => {
      const generation = loadGenerationRef.current;
      const requestedSessionId = sessionId;
      const stillCurrent = () =>
        generation === loadGenerationRef.current && sessionIdRef.current === requestedSessionId;

      if (!stillCurrent()) {
        return undefined;
      }

      let sandboxId = findSandboxIdInSnapshot(snapshotRef.current, turnId);
      // ponytail: bounded linear page-in — the gateway has no direct
      // session→sandbox lookup; a backend lookup route is the upgrade path.
      for (
        let i = 0;
        sandboxId == null &&
        stillCurrent() &&
        snapshotRef.current.historyPagination?.hasOlder === true &&
        i < MAX_SANDBOX_HISTORY_PAGE_INS;
        i++
      ) {
        await loadOlderHistory();
        if (!stillCurrent()) {
          return undefined;
        }
        sandboxId = findSandboxIdInSnapshot(snapshotRef.current, turnId);
      }
      return stillCurrent() ? sandboxId : undefined;
    },
    [loadOlderHistory, sessionId],
  );

  return {
    messages,
    pendingApprovals,
    isRunning,
    resumeUnavailable,
    isLoading,
    isLoadingOlderHistory,
    hasOlderHistory,
    loadOlderHistory,
    resolveSandboxIdForTurn,
    lastUsedModel,
    retryLoad,
    sendTurn,
    cancel,
    respondToToolApproval,
    respondToToolResponse,
    continueMcpAuth,
    resumeRun,
    branchFromTurn,
    resetFromTurn,
    editFromTurn,
    syncLatestTurn,
  };
}

export { findPausedAssistantMessage };
