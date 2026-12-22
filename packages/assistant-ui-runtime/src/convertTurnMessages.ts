import type {
  AppendMessage,
  CompleteAttachment,
  ExportedMessageRepositoryItem,
  MessageStatus,
  ThreadMessage,
  ThreadUserMessagePart,
} from '@assistant-ui/core';
import {
  ASSISTANT_MESSAGE_STATUS_REASON,
  ASSISTANT_MESSAGE_STATUS_TYPE,
  completeAssistantStatus,
  isRequiresActionToolCalls,
  runningAssistantStatus,
  toolCallsRequiredAssistantStatus,
} from './assistantMessageStatus.js';
import type {
  AttachmentContent,
  CreateTurnUserMessage,
  CreateTurnUserMessageContent,
  McpAuthRequiredEvent,
  PersistedTurnEvent,
  SessionEventItem,
  Turn,
  TurnCreatedEvent,
  TurnEvent,
  TurnInputItem,
  TurnStreamData,
  TurnUpdateEvent,
  UserMessageContent,
} from './server/index.js';
import { EVENT_TYPE, isPendingApprovalToolCallRef, TURN_STATUS } from './server/index.js';
import type { AgentChatServer } from './server/types.js';

import {
  ARTIFACT_ATTACHMENT_MIME_TYPE,
  artifactPartToAttachment,
  parseArtifactAttachment,
} from './artifactAttachment.js';
import { ROOT_THREAD_ID } from './constants.js';
import { extractTurnUserText } from './extractTurnUserText.js';
import {
  buildRootAssistantFoldForIds,
  earliestOpenModelMessageId,
  findFirstPendingApprovalThreadId,
  findFirstPendingResponseThreadId,
  ingestStreamEvent,
  ingestTurnEvent,
  PeerThreadFoldState,
  retireHarnessApprovals,
  type ThreadBucket,
} from './foldPeerThreads.js';
import { drainListPages } from './listPages.js';
import { buildMcpAuthTextParts, mcpAuthAssistantStatus, mcpAuthMessageCustom } from './mcpAuth.js';
import {
  CANCELLATION_REASON_CUSTOM_KEY,
  MESSAGE_CUSTOM_KEY,
  toolCallGroupingCustom,
  type ToolCallGrouping,
} from './messageCustomMetadata.js';
import type { AssistantContentPart } from './modelMessageContent.js';
import { extractImageUrlFromUserContentItem, imageUrlToAttachment } from './modelMessageImageContent.js';
import {
  createEmptySessionSnapshot,
  emptyRequiredActionsOverlay,
  replaceSessionSnapshot,
  sessionEventsToSessionRecord,
  sessionRecordPreviousTurnId,
  STREAM_SEGMENT_STATUS,
  turnToSessionRecord,
  type ProjectSessionMessagesOptions,
  type RequiredActionsOverlay,
  type SessionHistoryPagination,
  type SessionSnapshot,
  type SessionTurnRecord,
} from './sessionSnapshot.js';
import {
  applyApprovalDecisionsToContent,
  collectApprovalDecisionsFromTurnInput,
  collectSubsequentApprovalDecisions,
  hasPendingToolApproval,
  messageHasPendingApprovals,
  toolApprovalMessageCustom,
  toolApprovalStatus,
} from './toolApproval.js';
import {
  applyStagedResponsesToContent,
  applyUserToolResponsesToFold,
  collectSubsequentToolResponses,
  collectToolResponsesFromTurnInput,
  hasPendingToolResponse,
  messageHasPendingResponses,
  toolResponseMessageCustom,
  toolResponseStatus,
} from './toolResponse.js';
import { appendMcpAuthToTurnContent, appendToolApprovalToTurnContent } from './turnEventHelpers.js';
import { subscribeCursorForEvent, type TurnStreamUpdate, type TurnSubscribeCursor } from './turnStreamUpdate.js';

const MESSAGE_ID_SUFFIX = {
  ASSISTANT: '-assistant',
  USER: '-user',
} as const;

export { CANCELLATION_REASON_CUSTOM_KEY } from './messageCustomMetadata.js';

/**
 * Turn / event → assistant-ui normalization
 *
 * This module is the projection layer: it turns gateway session state into
 * `ThreadMessage[]` for `@assistant-ui/core`. The hook in
 * `useTrueForgeAgentMessages.ts` owns the mutable `SessionSnapshot`; this
 * file defines how that snapshot is built and rendered.
 *
 * ## Data model
 *
 * Gateway side:
 * - A **session** has ordered **turns** (each with `input`, `state`, `listEvents`).
 * - A turn's **input** is either a user message (`user.message`) or a continuation
 *   (`user.tool_response`, `user.tool_approval`, …).
 * - **Events** (`model.message`, `tool.*`, `thread.created`, …) arrive on a
 *   **thread id**; the root conversation uses `ROOT_THREAD_ID` (`"main"`).
 *
 * Local side (`SessionSnapshot` in `sessionSnapshot.ts`):
 * - `fold` — accumulated events across all threads (see `foldPeerThreads.ts`).
 * - `turns` — committed turn records, each optionally storing
 *   `rootModelMessageIds` (root-thread `model.message` ids ingested with that turn).
 * - `pendingUser` / `activeStream` — optimistic UI while a turn is in flight.
 * - `groupRootBaseline` — root `model.message` ids that existed before the active
 *   turn group started; used to scope live streaming to the current group only.
 * - `requiredActions` — optimistic approval/response decisions awaiting server acknowledgement.
 *
 * Output:
 * - Alternating **user** / **assistant** `ThreadMessage` pairs.
 * - One assistant message per logical user turn, across all of its stream segments.
 *
 * ## Turn groups
 *
 * New sessions keep required actions on the original turn. The grouping logic
 * remains only to render historical sessions that stored approvals and tool
 * responses as separate continuation turns.
 *
 * Root content for a group is the union of `rootModelMessageIds` on every turn
 * in that group. Prior groups must not leak in: scope with
 * `rootModelMessageIdsSinceBaseline(fold, baseline)` where
 * `baseline = groupRootBaseline ?? computeGroupRootBaseline(turns)`.
 *
 * ## Pipeline
 *
 * 1. **Ingest** — `ingestStreamEvent` / `ingestTurnEvent` append events into
 *    per-thread buckets in `PeerThreadFoldState`. Deltas merge in place.
 *
 * 2. **Fold to content** — `buildRootAssistantContentForIds` walks scoped
 *    `model.message` ids and emits assistant-ui parts (reasoning, text, tool-call).
 *    Sub-agent child threads are attached under `create_sub_agent` tool-calls as
 *    nested `messages` (see `attachSubAgentMessages` in `foldPeerThreads.ts`).
 *
 * 3. **History projection** — `projectHistoryTurns` walks committed `turns`:
 *    - User turn → push user message; push assistant if the group has content.
 *    - Legacy continuation turn → merge assistant content into the prior message.
 *    - Apply answers from later continuation turns onto earlier tool-calls via
 *      `collectSubsequentApprovalDecisions` / `collectSubsequentToolResponses`.
 *    - A paused group's assistant message keeps `requires-action` until a later
 *      continuation turn resolves all its approvals/responses, then downgrades
 *      to the turn-state status (`complete`, `error`, `cancelled`).
 *
 * 4. **Live projection** — `projectSessionMessages` = history + `pendingUser` +
 *    `activeStream`. While streaming, `streamTurnEvents` yields content scoped to
 *    `groupRootBaseline`. When a segment pauses or disconnects,
 *    `projectActiveStreamUpdate` rebuilds from the fold without completing the
 *    logical turn.
 *
 * 5. **Staged overlay** — While an inbound event is being acknowledged, user
 *    decisions sit in `requiredActions` and are merged onto messages by
 *    `applyRequiredActionsOverlayToMessages` so the UI shows interrupt + result
 *    together. Each action is sent immediately; only `turn.update: running`
 *    confirms that every required action has been resolved.
 *
 * ## Required actions (assistant-ui mapping)
 *
 * | Gateway event / input        | assistant-ui representation                          |
 * |-----------------------------|------------------------------------------------------|
 * | `tool.approval_required`    | `tool-call` with `approval: { id }`, status          |
 * |                             | `requires-action` / `tool-calls`, custom thread id   |
 * | `user.tool_approval`        | closes `tool.approval_required`: sets `approval.approved` |
 * |                             | (+ optional reason) on tool-call                       |
 * | `tool.response_required`    | `tool-call` with `interrupt: { type: "human", … }`   |
 * | (ask_user_question)         | payload parsed from tool args (`askUserQuestion.ts`)   |
 * | `user.tool_response`        | closes `tool.response_required`: sets `result` on      |
 * |                             | tool-call and clears the pending `interrupt`           |
 * | `mcp.auth_required`         | Appended auth link text parts; status `interrupt`     |
 * | `user.mcp_auth_continue`    | Confirms browser auth; server decides when to run     |
 *
 * Sub-agent threads can have their own pending approval/response; metadata
 * `toolApprovalThreadId` / `toolResponseThreadId` on nested assistant messages
 * scopes inbound events to the correct thread.
 *
 * A sub-agent stays attached under the `create_sub_agent` tool-call that spawned
 * it. Paused and resumed stream segments keep appending to that same turn and
 * render under the same tool-call.
 *
 * INVARIANT — while a sub-agent is active the parent agent is paused awaiting a
 * required action. Responses are events on that turn, not a new `user.message`
 * turn; otherwise the active child would be split away from its tool-call.
 *
 * ## Assumptions
 *
 * - Root-thread model messages use `threadId === ROOT_THREAD_ID`.
 * - Turn order in `snapshot.turns` matches gateway chronological order.
 * - `rootModelMessageIds` on committed turns is accurate (set only after `turn.done`).
 * - Legacy continuation turns never carry `user.message`; that boundary exists
 *   only for backward-compatible history projection.
 * - Tool-call identity is stable via `toolCallId` across events, fold state, and
 *   assistant-ui parts.
 * - Reload (`buildSnapshotFromSessionEvents`) and live paths must produce the same
 *   per-group scoping; history uses cumulative `groupRootIds` per turn index,
 *   live uses `groupRootBaseline`.
 */

/** Cap how many event pages initial load / load-older may chain for a group boundary. */
const MAX_HISTORY_BOUNDARY_PAGES = 10;

interface FetchSessionEventsOptions {
  /**
   * Newest turn in the listing window (initial load and rewind). Lists that turn and
   * its ancestors. Omit to use the session last turn. Running-turn events are
   * excluded by the API — subscribe to that turn for live events.
   */
  lastTurnId?: string;
}

interface SessionEventsPageResult {
  /** Newest-first items from this request. */
  itemsNewestFirst: SessionEventItem[];
  olderPageToken?: string;
  hasOlder: boolean;
}

/**
 * Drops a leading incomplete turn (events before the first `turn.created`) that
 * appears when a page boundary splits a turn.
 */
function trimIncompleteLeadingEvents(itemsAsc: SessionEventItem[]): SessionEventItem[] {
  const start = itemsAsc.findIndex(item => item.event.type === EVENT_TYPE.TURN_CREATED);
  if (start === -1) {
    return [];
  }
  return itemsAsc.slice(start);
}

/**
 * Whether the oldest complete turn in a chronological window opens a user group.
 * `incomplete` means we still lack a finished oldest turn (need an older page).
 */
function oldestCompleteTurnGroupState(itemsAsc: SessionEventItem[]): 'user-group' | 'continuation' | 'incomplete' {
  const trimmed = trimIncompleteLeadingEvents(itemsAsc);
  if (trimmed.length === 0) {
    return 'incomplete';
  }
  const created = trimmed[0];
  if (created?.event.type !== EVENT_TYPE.TURN_CREATED) {
    return 'incomplete';
  }
  const hasDone = trimmed.some(item => item.turnId === created.turnId && item.event.type === EVENT_TYPE.TURN_DONE);
  if (!hasDone) {
    return 'incomplete';
  }
  return extractTurnUserText(created.event.input) != null ? 'user-group' : 'continuation';
}

async function fetchSessionEventsPage(
  server: AgentChatServer,
  sessionId: string,
  options?: FetchSessionEventsOptions & { pageToken?: string },
): Promise<SessionEventsPageResult> {
  const page = await server.listEvents({
    sessionId,
    ...(options?.lastTurnId != null ? { lastTurnId: options.lastTurnId } : {}),
    ...(options?.pageToken != null ? { pageToken: options.pageToken } : {}),
  });
  const olderPageToken = page.nextPageToken;
  const hasOlder = olderPageToken != null && olderPageToken !== '';
  return {
    itemsNewestFirst: page.data,
    ...(olderPageToken != null && olderPageToken !== '' ? { olderPageToken } : {}),
    hasOlder,
  };
}

interface SessionEventsWindow {
  itemsAsc: SessionEventItem[];
  olderPageToken?: string;
  hasOlder: boolean;
  /** Leading events cut from `itemsAsc` whose `turn.created` is still on an older page. */
  pendingItemsAsc: SessionEventItem[];
}

function toSessionEventsWindow(
  itemsNewestFirst: readonly SessionEventItem[],
  page: { olderPageToken?: string; hasOlder: boolean },
): SessionEventsWindow {
  const chronological = [...itemsNewestFirst].reverse();
  const itemsAsc = trimIncompleteLeadingEvents(chronological);
  const hasOlder = page.hasOlder && page.olderPageToken != null;
  return {
    itemsAsc,
    ...(hasOlder ? { olderPageToken: page.olderPageToken } : {}),
    hasOlder,
    // At the session start there is no older half to wait for.
    pendingItemsAsc: hasOlder ? chronological.slice(0, chronological.length - itemsAsc.length) : [],
  };
}

function toHistoryPagination(window: SessionEventsWindow): SessionHistoryPagination {
  return {
    hasOlder: window.hasOlder,
    ...(window.olderPageToken != null ? { olderPageToken: window.olderPageToken } : {}),
    ...(window.pendingItemsAsc.length > 0 ? { pendingItemsAsc: window.pendingItemsAsc } : {}),
  };
}

/**
 * Fetches pages until the chronological window starts on a complete user-message
 * turn group (or history is exhausted). `pendingItemsAsc` seeds the chain with a
 * split turn held back by the previous window.
 */
async function fetchSessionEventsWindow(
  server: AgentChatServer,
  sessionId: string,
  options?: FetchSessionEventsOptions & {
    pageToken?: string;
    pendingItemsAsc?: readonly SessionEventItem[];
  },
): Promise<SessionEventsWindow> {
  let itemsNewestFirst: SessionEventItem[] = [...(options?.pendingItemsAsc ?? [])].reverse();
  let pageToken = options?.pageToken;
  let window = toSessionEventsWindow(itemsNewestFirst, { hasOlder: false });

  for (let pageCount = 0; pageCount < MAX_HISTORY_BOUNDARY_PAGES; pageCount++) {
    const page = await fetchSessionEventsPage(server, sessionId, {
      ...(options?.lastTurnId != null ? { lastTurnId: options.lastTurnId } : {}),
      ...(pageToken != null ? { pageToken } : {}),
    });
    itemsNewestFirst = [...itemsNewestFirst, ...page.itemsNewestFirst];
    window = toSessionEventsWindow(itemsNewestFirst, page);
    if (oldestCompleteTurnGroupState(window.itemsAsc) === 'user-group' || !window.hasOlder) {
      return window;
    }
    pageToken = window.olderPageToken;
  }
  return window;
}

function cloneThreadBucket(bucket: ThreadBucket): ThreadBucket {
  return {
    events: new Map(bucket.events),
    modelMessageIds: [...bucket.modelMessageIds],
    toolResults: new Map(bucket.toolResults),
    toolResultCreatedAt: new Map(bucket.toolResultCreatedAt),
    pendingApprovals: new Map(bucket.pendingApprovals),
    approvalDecisions: new Map(bucket.approvalDecisions),
    pendingResponses: new Map(bucket.pendingResponses),
    harnessToolCalls: new Map(bucket.harnessToolCalls),
    done: bucket.done,
    // Keep sub-agent failure text so a cloned bucket still shows as failed.
    ...(bucket.error != null ? { error: bucket.error } : {}),
    ...(bucket.title != null ? { title: bucket.title } : {}),
    ...(bucket.agentInfo != null ? { agentInfo: bucket.agentInfo } : {}),
  };
}

/** Prepends older fold state ahead of the currently loaded fold (scroll-up). */
export function prependFoldState(older: PeerThreadFoldState, newer: PeerThreadFoldState): PeerThreadFoldState {
  const result = new PeerThreadFoldState();
  const threadIds = new Set([...older.threads.keys(), ...newer.threads.keys()]);
  for (const threadId of threadIds) {
    const olderBucket = older.threads.get(threadId);
    const newerBucket = newer.threads.get(threadId);
    if (olderBucket == null && newerBucket != null) {
      result.threads.set(threadId, cloneThreadBucket(newerBucket));
      continue;
    }
    if (newerBucket == null && olderBucket != null) {
      result.threads.set(threadId, cloneThreadBucket(olderBucket));
      continue;
    }
    if (olderBucket == null || newerBucket == null) {
      continue;
    }
    result.threads.set(threadId, {
      events: new Map([...olderBucket.events, ...newerBucket.events]),
      modelMessageIds: [...olderBucket.modelMessageIds, ...newerBucket.modelMessageIds],
      toolResults: new Map([...olderBucket.toolResults, ...newerBucket.toolResults]),
      toolResultCreatedAt: new Map([...olderBucket.toolResultCreatedAt, ...newerBucket.toolResultCreatedAt]),
      pendingApprovals: new Map([...olderBucket.pendingApprovals, ...newerBucket.pendingApprovals]),
      approvalDecisions: new Map([...olderBucket.approvalDecisions, ...newerBucket.approvalDecisions]),
      pendingResponses: new Map([...olderBucket.pendingResponses, ...newerBucket.pendingResponses]),
      harnessToolCalls: new Map([...olderBucket.harnessToolCalls, ...newerBucket.harnessToolCalls]),
      done: newerBucket.done || olderBucket.done,
      // Prefer the newer failure text; if only the older turn failed, keep that.
      ...(newerBucket.error != null || olderBucket.error != null
        ? { error: newerBucket.error ?? olderBucket.error }
        : {}),
      ...(newerBucket.title != null || olderBucket.title != null
        ? { title: newerBucket.title ?? olderBucket.title }
        : {}),
      ...(newerBucket.agentInfo != null || olderBucket.agentInfo != null
        ? { agentInfo: newerBucket.agentInfo ?? olderBucket.agentInfo }
        : {}),
    });
  }
  for (const [threadId, link] of older.threadParents) {
    result.threadParents.set(threadId, link);
  }
  for (const [threadId, link] of newer.threadParents) {
    result.threadParents.set(threadId, link);
  }
  for (const [eventId, messageTurnId] of older.modelMessageTurnIds) {
    result.modelMessageTurnIds.set(eventId, messageTurnId);
  }
  for (const [eventId, messageTurnId] of newer.modelMessageTurnIds) {
    result.modelMessageTurnIds.set(eventId, messageTurnId);
  }
  for (const eventId of [...older.ingestedEventIds, ...newer.ingestedEventIds]) {
    result.ingestedEventIds.add(eventId);
  }
  return result;
}

/**
 * Ingests a chronologically ordered list of session-level event items into the
 * snapshot. `turn.created` marks the start of a turn (provides user input),
 * content events are folded as usual, and `turn.done` finalises the turn record
 * and pushes it to `snapshot.turns`.
 *
 * `onTurnComplete` is called after each `turn.done` with the partially-built
 * snapshot so callers can update UI progressively. The fold state is correct at
 * that point for every turn up to and including the just-completed one.
 */
function ingestSessionEventsIntoSnapshot(
  snapshot: SessionSnapshot,
  items: SessionEventItem[],
  onTurnComplete?: (snap: SessionSnapshot) => void,
): void {
  let currentTurnId: string | null = null;
  let currentCreatedEvent: TurnCreatedEvent | null = null;
  let currentContentEvents: TurnEvent[] = [];
  let beforeCount = 0;
  // Session-scoped: sandbox.created fires when a sandbox is (re)created and the
  // sandbox is reused by later turns, so carry the latest one forward.
  let sessionSandboxId: string | undefined;

  for (const item of items) {
    const { turnId, event } = item;

    if (event.type === EVENT_TYPE.TURN_CREATED) {
      currentTurnId = turnId;
      currentCreatedEvent = event;
      currentContentEvents = [];
      beforeCount = snapshot.fold.threads.get(ROOT_THREAD_ID)?.modelMessageIds.length ?? 0;
    } else if (event.type === EVENT_TYPE.TURN_DONE) {
      retireHarnessApprovals(snapshot.fold);
      if (currentTurnId == null || currentCreatedEvent == null) {
        continue;
      }

      const afterBucket = snapshot.fold.threads.get(ROOT_THREAD_ID);
      const rootModelMessageIds = (afterBucket?.modelMessageIds ?? []).slice(beforeCount);

      const sandboxEvent = currentContentEvents.find(
        (ev): ev is Extract<TurnEvent, { type: typeof EVENT_TYPE.SANDBOX_CREATED }> =>
          ev.type === EVENT_TYPE.SANDBOX_CREATED,
      );
      sessionSandboxId = sandboxEvent?.sandboxId ?? sessionSandboxId;

      applyUserToolResponsesToFold(snapshot.fold, currentCreatedEvent.input ?? []);
      snapshot.turns.push(
        sessionEventsToSessionRecord(currentTurnId, currentCreatedEvent, event, rootModelMessageIds, sessionSandboxId),
      );
      snapshot.pendingMcpAuth = undefined;

      // Pass a new object reference so React's Object.is check in
      // useState sees a changed value and schedules a re-render.
      // The snapshot is mutated in place throughout this loop, so
      // passing `snapshot` directly would make every tick look identical
      // to React after the first setSnapshot call.
      onTurnComplete?.(replaceSessionSnapshot(snapshot, {}));

      currentTurnId = null;
      currentCreatedEvent = null;
      currentContentEvents = [];
    } else if (event.type === EVENT_TYPE.TURN_UPDATE) {
      // Lifecycle updates describe the open turn but do not belong in a thread
      // bucket. resolveSessionTip reads the latest update below.
      // Do not clear pendingMcpAuth on running: approving one sub-agent makes the
      // turn running while another thread can still need MCP auth. Only
      // user.mcp_auth_continue / turn.done clear it.
      continue;
    } else {
      if (currentTurnId != null) {
        if (event.type === EVENT_TYPE.MCP_AUTH_REQUIRED) {
          snapshot.pendingMcpAuth = event;
        } else if (event.type === EVENT_TYPE.USER_MCP_AUTH_CONTINUE) {
          snapshot.pendingMcpAuth = undefined;
        }
        ingestTurnEvent(snapshot.fold, event, currentTurnId);
        currentContentEvents.push(event);
      }
    }
  }
}

function rootModelMessageIdsForOpenTip(snapshot: SessionSnapshot): readonly string[] {
  const committed = new Set(snapshot.turns.flatMap(turn => turn.rootModelMessageIds ?? []));
  const rootIds = snapshot.fold.threads.get(ROOT_THREAD_ID)?.modelMessageIds ?? [];
  return rootIds.filter(id => !committed.has(id));
}

/** Commits an open tip that finished before `turn.done` was in the events page. */
function commitFinishedOpenTip(snapshot: SessionSnapshot, turn: Turn): SessionSnapshot {
  if (snapshot.turns.some(existing => existing.id === turn.id)) {
    return snapshot;
  }
  return replaceSessionSnapshot(snapshot, {
    turns: [
      ...snapshot.turns,
      {
        ...turnToSessionRecord(turn),
        rootModelMessageIds: rootModelMessageIdsForOpenTip(snapshot),
      },
    ],
  });
}

function attachRunningTurn(
  snapshot: SessionSnapshot,
  runningTurn: Turn | undefined,
  sandboxId?: string,
): SessionSnapshot {
  if (runningTurn == null) {
    return snapshot;
  }
  const pendingUserText = extractTurnUserText(runningTurn.input);
  // Tip is not in `turns` yet. Baseline every completed turn's root
  // model.message (same as live send) so computeGroupRootBaseline cannot
  // treat the last completed user turn as the active group. Do NOT use the
  // fold's modelMessageIds here — tip events are already folded from /events,
  // and including them would make subscribe rebuilds baseline the tip away.
  const priorRootModelMessageIds = snapshot.turns.flatMap(turn => turn.rootModelMessageIds ?? []);
  const groupRootBaseline =
    pendingUserText !== undefined ? priorRootModelMessageIds : computeGroupRootBaseline(snapshot.turns);
  const rootModelMessageIds = rootModelMessageIdsSinceBaseline(snapshot.fold, priorRootModelMessageIds);
  const activeUpdate = buildTurnUpdateFromFold(
    snapshot.fold,
    {
      state: runningTurn.state,
      pendingMcpAuth: snapshot.pendingMcpAuth,
    },
    rootModelMessageIds,
  );
  const shouldProjectActiveStream = runningTurn.state.status === TURN_STATUS.PAUSED || activeUpdate.content.length > 0;
  return replaceSessionSnapshot(snapshot, {
    runningTurn,
    unstable_resume: true,
    groupRootBaseline,
    ...(shouldProjectActiveStream
      ? {
          activeStream: {
            turnId: runningTurn.id,
            update: {
              ...activeUpdate,
              turnState: runningTurn.state,
              ...(sandboxId != null
                ? {
                    metadata: {
                      ...activeUpdate.metadata,
                      custom: {
                        ...activeUpdate.metadata?.custom,
                        [MESSAGE_CUSTOM_KEY.SANDBOX_ID]: sandboxId,
                      },
                    },
                  }
                : {}),
            },
            segmentStatus:
              runningTurn.state.status === TURN_STATUS.PAUSED
                ? STREAM_SEGMENT_STATUS.PAUSED
                : STREAM_SEGMENT_STATUS.DISCONNECTED,
          },
        }
      : {}),
    ...(pendingUserText !== undefined
      ? {
          pendingUser: {
            turnId: runningTurn.id,
            content: extractTurnUserMessageContent(runningTurn.input),
            createdAt: new Date(runningTurn.createdAt),
          },
        }
      : {}),
  });
}

/**
 * Last `turn.created` in ASC event order with no following `turn.done` — the
 * open tip of the active branch in this window.
 */
function findOpenTurnCreated(
  itemsAsc: readonly SessionEventItem[],
): { turnId: string; event: TurnCreatedEvent; update?: TurnUpdateEvent; sandboxId?: string } | undefined {
  let open: { turnId: string; event: TurnCreatedEvent; update?: TurnUpdateEvent; sandboxId?: string } | undefined;
  for (const item of itemsAsc) {
    if (item.event.type === EVENT_TYPE.TURN_CREATED) {
      open = { turnId: item.turnId, event: item.event };
    } else if (item.event.type === EVENT_TYPE.TURN_UPDATE && open?.turnId === item.turnId) {
      open = { ...open, update: item.event };
    } else if (item.event.type === EVENT_TYPE.SANDBOX_CREATED && open?.turnId === item.turnId) {
      open = { ...open, sandboxId: item.event.sandboxId };
    } else if (item.event.type === EVENT_TYPE.TURN_DONE) {
      open = undefined;
    }
  }
  return open;
}

function turnFromCreatedEvent(options: {
  sessionId: string;
  turnId: string;
  event: TurnCreatedEvent;
  update?: TurnUpdateEvent;
}): Turn {
  const { sessionId, turnId, event, update } = options;
  return {
    id: turnId,
    sessionId,
    state:
      update?.state.status === TURN_STATUS.PAUSED ? { status: TURN_STATUS.PAUSED } : { status: TURN_STATUS.RUNNING },
    createdAt: event.createdAt,
    ...(event.input != null ? { input: event.input } : {}),
    ...(event.previousTurnId === undefined ? {} : { previousTurnId: event.previousTurnId }),
  };
}

interface SessionTip {
  /** Non-terminal turn to subscribe to; absent once the tip has finished. */
  runningTurn?: Turn;
  sandboxId?: string;
  /**
   * Open tip that finished between `listEvents` and `getTurn`. It was not in
   * the events page as `turn.done`, so the caller must commit it or the user
   * message painted from the progress snapshot disappears.
   */
  finishedTurn?: Turn;
  /**
   * Tip input that event ingestion could not apply, because it only folds a
   * turn's input once that turn's `turn.done` arrives. Answered ask-user
   * prompts and approvals live here, so this must be folded even when the tip
   * is no longer running.
   */
  continuationInput: readonly TurnInputItem[];
}

/**
 * Resolves the tip turn of the active branch for resume/subscribe.
 *
 * An open `turn.created` with no later `turn.done` is the tip. `listEvents`
 * includes that turn, so a finished window needs no extra turns fetch.
 */
async function resolveSessionTip(options: {
  server: AgentChatServer;
  sessionId: string;
  itemsAsc: readonly SessionEventItem[];
}): Promise<SessionTip> {
  const open = findOpenTurnCreated(options.itemsAsc);
  if (open == null) {
    return { continuationInput: [] };
  }

  const { server, sessionId } = options;
  const continuationInput = open.event.input ?? [];
  if (typeof server.getTurn === 'function') {
    try {
      const turn = await server.getTurn({
        sessionId,
        turnId: open.turnId,
      });
      if (turn.state.status === TURN_STATUS.RUNNING || turn.state.status === TURN_STATUS.PAUSED) {
        // getTurn is after listEvents — prefer it over a stale events-page pause
        // so a tip that resumed between the two calls keeps requires-action off.
        return {
          runningTurn: turn,
          ...(open.sandboxId != null ? { sandboxId: open.sandboxId } : {}),
          continuationInput: turn.input ?? continuationInput,
        };
      }
      // Tip finished between listEvents and getTurn: nothing to
      // resume, but its answers still belong in the fold, and the turn
      // itself must be committed so the painted user message stays.
      return { finishedTurn: turn, continuationInput: turn.input ?? continuationInput };
    } catch {
      // getTurn failed; synthesize from the open turn.created below.
    }
  }
  return {
    runningTurn: turnFromCreatedEvent({
      sessionId,
      turnId: open.turnId,
      event: open.event,
      ...(open.update != null ? { update: open.update } : {}),
    }),
    ...(open.sandboxId != null ? { sandboxId: open.sandboxId } : {}),
    continuationInput,
  };
}

/**
 * Builds a session snapshot using the session-level `listEvents` API.
 *
 * Loads the newest event page (extending only when a page boundary splits a
 * turn group), then leaves older pages for `prependOlderSessionHistory`.
 * A currently-running tip is an open `turn.created` in that window.
 *
 * `onProgress` fires after each complete turn, then once with the paintable
 * window before `getTurn`, so callers can clear loading before the tip is confirmed.
 */
export async function buildSnapshotFromSessionEvents(
  server: AgentChatServer,
  sessionId: string,
  onProgress?: (snap: SessionSnapshot) => void,
): Promise<SessionSnapshot> {
  const window = await fetchSessionEventsWindow(server, sessionId);
  const historyPagination = toHistoryPagination(window);

  const snapshot = createEmptySessionSnapshot();
  ingestSessionEventsIntoSnapshot(snapshot, window.itemsAsc, onProgress);

  const withHistory = replaceSessionSnapshot(snapshot, {
    historyEvents: window.itemsAsc,
    historyPagination,
  });

  const open = findOpenTurnCreated(window.itemsAsc);
  // The open tip is not in `turns` until `turn.done`. Attach it from the
  // event so the first paint includes its user message. Include the latest
  // turn.update so a paused tip is not painted as running before getTurn.
  const paintable =
    open == null
      ? withHistory
      : attachRunningTurn(
          withHistory,
          turnFromCreatedEvent({
            sessionId,
            turnId: open.turnId,
            event: open.event,
            ...(open.update != null ? { update: open.update } : {}),
          }),
          open.sandboxId,
        );
  if (open != null) {
    applyUserToolResponsesToFold(paintable.fold, open.event.input ?? []);
  }
  // Scroll-up waits until this function returns. Publishing `hasOlder` on the
  // pre-getTurn paint lets HistoryLoader prepend, and the caller's final
  // setSnapshot then replaces that prepend with this window.
  const progressSnapshot: SessionSnapshot = { ...paintable };
  delete progressSnapshot.historyPagination;
  onProgress?.(progressSnapshot);

  const tip = await resolveSessionTip({
    server,
    sessionId,
    itemsAsc: window.itemsAsc,
  });
  // The tip has no turn.done in this window, so ingestion never folded its
  // input. Apply it here so answered approvals / ask-user prompts are not
  // restored as pending after a refresh. `getTurn` may carry answers that
  // were not on `turn.created`; the write is keyed by tool call id.
  applyUserToolResponsesToFold(withHistory.fold, tip.continuationInput);
  if (tip.finishedTurn != null) {
    return commitFinishedOpenTip(withHistory, tip.finishedTurn);
  }
  return attachRunningTurn(withHistory, tip.runningTurn, tip.sandboxId);
}

/**
 * Fetches the next older `listEvents` window and prepends it onto `snapshot`
 * without tearing down live stream / pending UI state.
 */
export async function prependOlderSessionHistory(
  server: AgentChatServer,
  sessionId: string,
  snapshot: SessionSnapshot,
): Promise<SessionSnapshot> {
  const pagination = snapshot.historyPagination;
  if (pagination?.hasOlder !== true || pagination.olderPageToken == null) {
    return snapshot;
  }

  const window = await fetchSessionEventsWindow(server, sessionId, {
    pageToken: pagination.olderPageToken,
    ...(pagination.pendingItemsAsc != null ? { pendingItemsAsc: pagination.pendingItemsAsc } : {}),
  });
  if (window.itemsAsc.length === 0) {
    // Still inside one turn longer than the page cap: keep its events and cursor.
    return replaceSessionSnapshot(snapshot, { historyPagination: toHistoryPagination(window) });
  }

  const olderSnap = createEmptySessionSnapshot();
  ingestSessionEventsIntoSnapshot(olderSnap, window.itemsAsc);

  const existingIds = new Set(snapshot.turns.map(turn => turn.id));
  const olderTurns = olderSnap.turns.filter(turn => !existingIds.has(turn.id));
  const mergedFold = prependFoldState(olderSnap.fold, snapshot.fold);
  const historyEvents = [...window.itemsAsc, ...(snapshot.historyEvents ?? [])];
  const olderRootIds = olderTurns.flatMap(turn => turn.rootModelMessageIds ?? []);

  // Forward-propagate sandbox identity revealed by older pages onto
  // already-loaded newer turns that reused the sandbox without emitting
  // sandbox.created. A turn's own sandboxId (a mid-session re-create) wins.
  let knownSandboxId: string | undefined;
  const mergedTurns = [...olderTurns, ...snapshot.turns].map(turn => {
    if (turn.sandboxId != null) {
      knownSandboxId = turn.sandboxId;
      return turn;
    }
    if (knownSandboxId != null) {
      return { ...turn, sandboxId: knownSandboxId };
    }
    return turn;
  });

  return replaceSessionSnapshot(snapshot, {
    fold: mergedFold,
    turns: mergedTurns,
    historyEvents,
    historyPagination: toHistoryPagination(window),
    ...(snapshot.groupRootBaseline != null
      ? {
          groupRootBaseline: [...olderRootIds, ...snapshot.groupRootBaseline],
        }
      : {}),
  });
}

export interface ConvertTurnsResult {
  messages: ThreadMessage[];
  foldState: PeerThreadFoldState;
  runningTurn?: Turn;
  unstable_resume?: boolean;
}

function assistantStatusFromTurnState(state: Turn['state']): MessageStatus {
  switch (state.status) {
    case TURN_STATUS.DONE:
      return completeAssistantStatus();
    case TURN_STATUS.ERROR:
      return {
        type: ASSISTANT_MESSAGE_STATUS_TYPE.INCOMPLETE,
        reason: ASSISTANT_MESSAGE_STATUS_REASON.ERROR,
        error: state.message,
      };
    case TURN_STATUS.CANCELLED:
      return {
        type: ASSISTANT_MESSAGE_STATUS_TYPE.INCOMPLETE,
        reason: ASSISTANT_MESSAGE_STATUS_REASON.CANCELLED,
      };
    case TURN_STATUS.RUNNING:
      return runningAssistantStatus();
    case TURN_STATUS.PAUSED:
      return toolCallsRequiredAssistantStatus();
  }
}

/**
 * Cancelled-turn UI flow (chat + session detail share this projection):
 *
 * Example: turn.done { status: "cancelled", reason: "abandoned" } with no model
 * text. Without special handling the chat would show only the user bubble.
 *
 * 1. Live SSE — streamTurnEvents yields status cancelled +
 *    metadata.cancellationReason = "abandoned" (no synthetic text part).
 * 2. Commit — commitActiveStream reads that key, stores TurnStateCancelled on
 *    the turn record (not a fake "done"), then clears activeStream.
 * 3. History / reload — projectHistoryTurns sees state.cancelled, puts the wire
 *    reason on metadata.custom, and always emits an assistant row even when the
 *    fold has no model.message parts. trueforge-ui renders the orange banner.
 *
 * assistant-ui MessageStatus only knows reason: "cancelled" (no wire reason),
 * so the human-readable reason lives on metadata.custom.cancellationReason.
 */

/**
 * Normal turns only get an assistant bubble when the model produced content.
 * Cancelled/error turns still need a bubble so the banner/error chrome can show.
 */
function shouldEmitTerminalAssistant(state: Turn['state'], content: readonly AssistantContentPart[]): boolean {
  return content.length > 0 || state.status === TURN_STATUS.CANCELLED || state.status === TURN_STATUS.ERROR;
}

function resolveCreatedAt(
  messageId: string,
  fallback: Date,
  options?: ProjectSessionMessagesOptions,
  replace = false,
): Date {
  return options?.getCreatedAt?.(messageId, fallback, replace) ?? fallback;
}

function parseDataUriMime(data: string): string {
  if (!data.startsWith('data:')) {
    return 'application/octet-stream';
  }
  const match = /^data:([^;,]+)/.exec(data);
  return match?.[1] ?? 'application/octet-stream';
}

function fileContentToAttachment(file: FileContent, attachmentId: string): CompleteAttachment {
  const mimeType = parseDataUriMime(file.data);
  if (mimeType.startsWith('image/')) {
    return {
      id: attachmentId,
      type: 'image',
      name: file.name,
      contentType: mimeType,
      status: { type: 'complete' },
      content: [{ type: 'image', image: file.data, filename: file.name }],
    };
  }
  return {
    id: attachmentId,
    type: 'file',
    name: file.name,
    contentType: mimeType,
    status: { type: 'complete' },
    content: [
      {
        type: 'file',
        mimeType,
        filename: file.name,
        data: file.data,
      },
    ],
  };
}

type StoredCompleteAttachment = CompleteAttachment & {
  attachmentId: string;
  attachmentSessionId: string | undefined;
  sizeBytes: number;
};
const INLINE_ATTACHMENT_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);

function storedContentToAttachment(
  part: AttachmentContent,
  attachmentId: string,
  options?: ProjectSessionMessagesOptions,
): StoredCompleteAttachment {
  return {
    id: attachmentId,
    type: INLINE_ATTACHMENT_TYPES.has(part.mimeType.toLowerCase()) ? 'image' : 'file',
    name: part.name,
    contentType: part.mimeType,
    attachmentId: part.attachmentId,
    attachmentSessionId: options?.attachmentSessionId,
    sizeBytes: part.sizeBytes,
    status: { type: 'complete' },
    content: [],
  };
}

/** Projects gateway turn input onto an assistant-ui user message (text + attachments). */
export function buildUserMessageFromTurnInput(
  turnId: string,
  input: Turn['input'] | CreateTurnUserMessage[],
  createdAt: string | Date,
  options?: ProjectSessionMessagesOptions,
): ThreadMessage {
  const fallback = createdAt instanceof Date ? createdAt : new Date(createdAt);
  const id = `${turnId}${MESSAGE_ID_SUFFIX.USER}`;
  const content: ThreadUserMessagePart[] = [];
  const attachments: CompleteAttachment[] = [];

  for (const item of input ?? []) {
    if (item.type !== EVENT_TYPE.USER_MESSAGE) {
      continue;
    }
    const messageContent = item.content;
    if (typeof messageContent === 'string') {
      content.push({ type: 'text', text: messageContent });
      continue;
    }
    for (const part of messageContent) {
      const imageUrl = extractImageUrlFromUserContentItem(part);
      if (imageUrl != null) {
        attachments.push(imageUrlToAttachment(imageUrl, `${turnId}-file-${String(attachments.length)}`));
        continue;
      }
      switch (part.type) {
        case 'text':
          content.push({ type: 'text', text: part.text });
          break;
        case 'file':
          attachments.push(fileContentToAttachment(part, `${turnId}-file-${String(attachments.length)}`));
          break;
        case 'artifact':
          attachments.push(artifactPartToAttachment(part, `${turnId}-artifact-${String(attachments.length)}`));
          break;
        case 'attachment':
          if ('name' in part) {
            attachments.push(
              storedContentToAttachment(part, `${turnId}-attachment-${String(attachments.length)}`, options),
            );
          }
          break;
      }
    }
  }

  return {
    id,
    role: 'user',
    content: content.length > 0 ? content : [{ type: 'text', text: '' }],
    attachments,
    createdAt: resolveCreatedAt(id, fallback, options),
    metadata: { custom: {} },
  };
}

function buildAssistantMessage(
  turnId: string,
  content: AssistantContentPart[],
  createdAt: string | Date,
  status: MessageStatus,
  custom: Record<string, unknown> = {},
  options?: ProjectSessionMessagesOptions,
  replaceCreatedAt = false,
): ThreadMessage {
  const fallback = createdAt instanceof Date ? createdAt : new Date(createdAt);
  const id = `${turnId}${MESSAGE_ID_SUFFIX.ASSISTANT}`;
  return {
    id,
    role: 'assistant',
    content,
    status,
    createdAt: resolveCreatedAt(id, fallback, options, replaceCreatedAt),
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      steps: [],
      custom,
    },
  };
}

async function ingestTurnEventsIntoFold(
  server: AgentChatServer,
  sessionId: string,
  turnId: string,
  foldState: PeerThreadFoldState,
): Promise<void> {
  if (server.listTurnEvents == null) {
    return;
  }
  const listTurnEvents = server.listTurnEvents.bind(server);
  const events = await drainListPages(pageToken =>
    listTurnEvents({
      sessionId,
      turnId,
      order: 'asc',
      ...(pageToken != null ? { pageToken } : {}),
    }),
  );
  ingestCollectedEventsIntoFold(foldState, events, turnId);
}

async function fetchTurnEvents(
  server: AgentChatServer,
  sessionId: string,
  turnId: string,
): Promise<PersistedTurnEvent[]> {
  if (server.listTurnEvents == null) {
    return [];
  }
  const listTurnEvents = server.listTurnEvents.bind(server);
  const events = await drainListPages(pageToken =>
    listTurnEvents({
      sessionId,
      turnId,
      order: 'asc',
      ...(pageToken != null ? { pageToken } : {}),
    }),
  );
  return events;
}

function ingestCollectedEventsIntoFold(
  foldState: PeerThreadFoldState,
  events: PersistedTurnEvent[],
  turnId: string,
): void {
  for (const event of events) {
    if (
      event.type === EVENT_TYPE.TURN_CREATED ||
      event.type === EVENT_TYPE.TURN_UPDATE ||
      event.type === EVENT_TYPE.TURN_DONE
    ) {
      continue;
    }
    ingestTurnEvent(foldState, event, turnId);
  }
}

async function fetchAllTurnEventsWithConcurrency(
  server: AgentChatServer,
  sessionId: string,
  turns: Turn[],
  concurrency: number,
): Promise<PersistedTurnEvent[][]> {
  const results = Array.from({ length: turns.length }, (): PersistedTurnEvent[] => []);
  const pool = new Set<Promise<void>>();
  for (let i = 0; i < turns.length; i++) {
    const idx = i;
    const turn = turns[idx];
    if (turn == null) {
      continue;
    }
    const p: Promise<void> = fetchTurnEvents(server, sessionId, turn.id).then(events => {
      results[idx] = events;
      pool.delete(p);
    });
    pool.add(p);
    if (pool.size >= concurrency) {
      await Promise.race(pool);
    }
  }
  await Promise.all(pool);
  return results;
}

export function rootModelMessageIdsSinceBaseline(
  foldState: PeerThreadFoldState,
  baseline: readonly string[],
): string[] {
  const bucket = foldState.threads.get(ROOT_THREAD_ID);
  if (bucket == null) {
    return [];
  }
  if (baseline.length === 0) {
    return [...bucket.modelMessageIds];
  }
  const baselineSet = new Set(baseline);
  return bucket.modelMessageIds.filter(id => !baselineSet.has(id));
}

export function computeGroupRootBaseline(turns: SessionTurnRecord[]): string[] {
  let groupStartIndex = turns.length - 1;
  while (groupStartIndex >= 0 && turns[groupStartIndex]?.userText == null) {
    groupStartIndex--;
  }
  const baseline: string[] = [];
  for (let i = 0; i < groupStartIndex; i++) {
    baseline.push(...(turns[i]?.rootModelMessageIds ?? []));
  }
  return baseline;
}

function buildTurnUpdateFromFold(
  foldState: PeerThreadFoldState,
  turn: Pick<Turn, 'state'> & { pendingMcpAuth?: McpAuthRequiredEvent | undefined },
  rootModelMessageIds: readonly string[],
): TurnStreamUpdate {
  // While we build this turn's messages, tell nested sub-agents that the parent
  // already ended (cancelled/error) so they do not stay stuck as "running".
  // Restore afterward so the flag does not leak into the next turn.
  const previousParentTerminal = foldState.parentTerminalStatus;
  const previousSettledCompletedAt = foldState.settledTurnCompletedAtMs;
  // Paused turns are still active, so they do not settle a completion time.
  foldState.settledTurnCompletedAtMs =
    turn.state.status === TURN_STATUS.RUNNING || turn.state.status === TURN_STATUS.PAUSED
      ? undefined
      : Date.parse(turn.state.completedAt);
  if (turn.state.status === TURN_STATUS.CANCELLED) {
    foldState.parentTerminalStatus = 'cancelled';
  } else if (turn.state.status === TURN_STATUS.ERROR) {
    foldState.parentTerminalStatus = 'error';
  } else {
    foldState.parentTerminalStatus = undefined;
  }
  try {
    const { parts: content, ...grouping } = buildRootAssistantFoldForIds(foldState, rootModelMessageIds);
    const approvalThreadId = findFirstPendingApprovalThreadId(foldState);
    const responseThreadId = findFirstPendingResponseThreadId(foldState);
    // Approvals / ask-user before MCP auth when both are open on the same pause.
    // Keep pendingMcpAuth on metadata (no Connect text yet) so the composer can
    // switch to Connect as soon as the last approval clears — without waiting
    // for the next SSE pause.
    if (approvalThreadId != null || responseThreadId != null) {
      const custom = {
        ...(approvalThreadId != null ? toolApprovalMessageCustom(approvalThreadId) : {}),
        ...(responseThreadId != null ? toolResponseMessageCustom(responseThreadId) : {}),
        ...(turn.pendingMcpAuth != null ? mcpAuthMessageCustom(turn.pendingMcpAuth.mcpServers) : {}),
      };
      return withToolCallGrouping(
        {
          content,
          status: approvalThreadId != null ? toolApprovalStatus() : toolResponseStatus(),
          metadata: { custom },
        },
        grouping,
      );
    }
    if (turn.pendingMcpAuth != null) {
      return withToolCallGrouping(
        {
          content: [...content, ...buildMcpAuthTextParts(turn.pendingMcpAuth.mcpServers)],
          status: mcpAuthAssistantStatus(),
          metadata: { custom: mcpAuthMessageCustom(turn.pendingMcpAuth.mcpServers) },
        },
        grouping,
      );
    }
    let update: TurnStreamUpdate = { content };
    update = appendMcpAuthToTurnContent(update.content, turn);
    update = appendToolApprovalToTurnContent(update, turn);
    // Paused with every prompt answered (not yet resumed): leave status unset.
    return withToolCallGrouping(update, grouping);
  } finally {
    foldState.parentTerminalStatus = previousParentTerminal;
    foldState.settledTurnCompletedAtMs = previousSettledCompletedAt;
  }
}

// Every root update path (live stream, cancel, approval pause, MCP auth, history replay) goes through here, so
// the UI always gets the tool-call grouping. When no response had tool calls, we return the update unchanged so
// messages without tools don't get empty grouping keys.
function withToolCallGrouping(update: TurnStreamUpdate, grouping: ToolCallGrouping): TurnStreamUpdate {
  const groups = toolCallGroupingCustom(grouping);
  const reasoningTimes =
    grouping.reasoningStartedAtMs.length > 0
      ? { [MESSAGE_CUSTOM_KEY.AGENT_STEP_REASONING_TIMES]: grouping.reasoningStartedAtMs }
      : {};
  if (Object.keys(groups).length === 0 && Object.keys(reasoningTimes).length === 0) {
    return update;
  }
  return {
    ...update,
    metadata: {
      ...update.metadata,
      custom: {
        ...update.metadata?.custom,
        ...groups,
        ...reasoningTimes,
      },
    },
  };
}

// The fold holds the whole session, but a live bubble shows only the current turn group (user turn plus any
// approval/response resumes). When a baseline is known we drop ids from earlier groups so old answers don't leak in;
// without one we fold every root model message.
function rootIdsForStream(foldState: PeerThreadFoldState, groupRootBaseline: readonly string[] | undefined): string[] {
  return groupRootBaseline != null
    ? rootModelMessageIdsSinceBaseline(foldState, groupRootBaseline)
    : [...(foldState.threads.get(ROOT_THREAD_ID)?.modelMessageIds ?? [])];
}

// Every live yield (each delta, cancel, approval/response pause, sandbox tail) needs the current group's parts plus
// their parallel groups; building both here from one id list keeps them in sync and keeps existing metadata intact.
function buildRootContentUpdate(
  foldState: PeerThreadFoldState,
  groupRootBaseline: readonly string[] | undefined,
  extra?: Omit<TurnStreamUpdate, 'content'>,
): TurnStreamUpdate {
  const ids = rootIdsForStream(foldState, groupRootBaseline);
  const { parts: content, ...grouping } = buildRootAssistantFoldForIds(foldState, ids);
  return withToolCallGrouping({ content, ...extra }, grouping);
}

function contentHasPendingRequiredActions(content: readonly AssistantContentPart[]): boolean {
  const message: ThreadMessage = {
    id: 'pending-check',
    role: 'assistant',
    content,
    status: completeAssistantStatus(),
    createdAt: new Date(),
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      steps: [],
      custom: {},
    },
  };
  return messageHasPendingApprovals(message) || messageHasPendingResponses(message);
}

function resolveProjectedRequiredActionState(
  turnUpdate: TurnStreamUpdate,
  content: readonly AssistantContentPart[],
  record: Pick<Turn, 'state'>,
): { status: MessageStatus; custom: Record<string, unknown> } {
  let status = turnUpdate.status ?? assistantStatusFromTurnState(record.state);
  let custom = { ...(turnUpdate.metadata?.custom ?? {}) };

  if (
    status.type === ASSISTANT_MESSAGE_STATUS_TYPE.REQUIRES_ACTION &&
    status.reason === ASSISTANT_MESSAGE_STATUS_REASON.TOOL_CALLS &&
    !contentHasPendingRequiredActions(content)
  ) {
    status =
      record.state.status === TURN_STATUS.PAUSED
        ? runningAssistantStatus()
        : assistantStatusFromTurnState(record.state);
    custom = omitWaitingThreadIds(custom);
  }

  return { status, custom };
}

function projectActiveStreamUpdate(snapshot: SessionSnapshot): TurnStreamUpdate {
  const activeStream = snapshot.activeStream;
  if (activeStream == null) {
    throw new Error('projectActiveStreamUpdate requires an active stream');
  }

  // MCP auth lives on the stream update / snapshot, not in the fold.
  // If the live update still shows Connect/Continue but the snapshot lost
  // that state, keep the live update so the prompt does not disappear.
  // Always rebuild for tool-approval pauses so other pending approvals stay
  // visible after the user allows one of them.
  // Once the live update has moved past MCP auth (e.g. tool approval), do not
  // reuse an old pendingMcpAuth from the snapshot — that would show the auth
  // prompt again on top of the new pause.
  const liveCustom = activeStream.update.metadata?.custom;
  const liveAffirmsMcpAuth = liveCustom?.[MESSAGE_CUSTOM_KEY.PENDING_MCP_AUTH] === true;
  if (liveAffirmsMcpAuth && snapshot.pendingMcpAuth == null) {
    return activeStream.update;
  }

  const baseline = snapshot.groupRootBaseline ?? computeGroupRootBaseline(snapshot.turns);
  const rootModelMessageIds = rootModelMessageIdsSinceBaseline(snapshot.fold, baseline);

  const { parts: foldContent, ...grouping } = buildRootAssistantFoldForIds(snapshot.fold, rootModelMessageIds);
  const content = foldContent.length > 0 ? foldContent : activeStream.update.content;

  const turnRecord = snapshot.turns.find(turn => turn.id === activeStream.turnId);
  const pendingMcpAuth = liveAffirmsMcpAuth ? (turnRecord?.pendingMcpAuth ?? snapshot.pendingMcpAuth) : undefined;
  const turnLike =
    turnRecord != null
      ? { state: turnRecord.state, pendingMcpAuth }
      : snapshot.runningTurn == null
        ? undefined
        : {
            state: snapshot.runningTurn.state,
            pendingMcpAuth,
          };

  const rebuilt =
    turnLike != null
      ? buildTurnUpdateFromFold(snapshot.fold, turnLike, rootModelMessageIds)
      : withToolCallGrouping({ content }, grouping);

  // The fold leaves status unset once every prompt is answered. Drop the
  // waiting status carried by the live update from before that answer. The
  // content check matters: a live update can carry prompts the fold has not seen.
  let metadata = rebuilt.metadata ?? activeStream.update.metadata;
  let status = rebuilt.status ?? activeStream.update.status;
  if (
    turnLike?.state.status === TURN_STATUS.PAUSED &&
    rebuilt.status == null &&
    isRequiresActionToolCalls(status) &&
    !contentHasPendingRequiredActions(content)
  ) {
    status = runningAssistantStatus();
    if (metadata?.custom != null) {
      metadata = { ...metadata, custom: omitWaitingThreadIds(metadata.custom) };
    }
  }
  return {
    ...activeStream.update,
    content,
    ...(metadata == null ? {} : { metadata }),
    ...(status == null ? {} : { status }),
  };
}

function omitWaitingThreadIds(custom: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(custom).filter(
      ([key]) =>
        key !== MESSAGE_CUSTOM_KEY.TOOL_APPROVAL_THREAD_ID && key !== MESSAGE_CUSTOM_KEY.TOOL_RESPONSE_THREAD_ID,
    ),
  );
}

function applyRequiredActionsOverlayToMessages(
  messages: ThreadMessage[],
  overlay: RequiredActionsOverlay,
): ThreadMessage[] {
  if (overlay.approvals.size === 0 && overlay.toolResponses.size === 0) {
    return messages;
  }

  return messages.map(message => {
    if (message.role !== 'assistant') {
      return message;
    }

    let { content } = message;
    if (overlay.approvals.size > 0) {
      content = applyApprovalDecisionsToContent(content, overlay.approvals);
    }
    if (overlay.toolResponses.size > 0) {
      content = applyStagedResponsesToContent(content, overlay.toolResponses);
    }

    if (content === message.content) {
      return message;
    }

    return { ...message, content: [...content] };
  });
}

type ThreadAssistantMessagePart = Extract<ThreadMessage, { role: 'assistant' }>['content'][number];
type AssistantToolCallPart = Extract<ThreadAssistantMessagePart, { type: 'tool-call' }>;

function stripInteractivePendingFromContent(
  content: readonly ThreadAssistantMessagePart[],
): ThreadAssistantMessagePart[] {
  return content.map(part => {
    if (part.type !== 'tool-call') {
      return part;
    }

    let next: AssistantToolCallPart = part;
    if (hasPendingToolResponse(part)) {
      const { interrupt, ...rest } = part;
      void interrupt;
      next = rest;
    }
    const approval = next.approval;
    if (approval != null && hasPendingToolApproval(approval)) {
      next = {
        ...next,
        approval: {
          ...approval,
          approved: false,
          reason: 'Superseded by a later message',
        },
      };
    }
    if (next.messages != null) {
      const nested = next.messages.map(message => {
        if (message.role !== 'assistant' || message.status.type !== 'requires-action') {
          return message;
        }
        return stripInteractivePendingFromAssistant(message);
      });
      next = { ...next, messages: nested };
    }
    return next;
  });
}

function stripInteractivePendingFromAssistant(
  message: Extract<ThreadMessage, { role: 'assistant' }>,
): Extract<ThreadMessage, { role: 'assistant' }> {
  const content = stripInteractivePendingFromContent(message.content);
  const custom = Object.fromEntries(
    Object.entries(message.metadata.custom).filter(
      ([key]) =>
        key !== MESSAGE_CUSTOM_KEY.PENDING_MCP_AUTH &&
        key !== MESSAGE_CUSTOM_KEY.MCP_SERVERS &&
        key !== MESSAGE_CUSTOM_KEY.TOOL_APPROVAL_THREAD_ID &&
        key !== MESSAGE_CUSTOM_KEY.TOOL_RESPONSE_THREAD_ID,
    ),
  );
  return {
    ...message,
    content,
    status: { type: 'complete', reason: 'stop' },
    metadata: {
      ...message.metadata,
      custom,
    },
  };
}

/** Clear interactive pause chrome on assistants that a later user message abandoned. */
function abandonSupersededPausedMessages(messages: readonly ThreadMessage[]): ThreadMessage[] {
  let lastUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') {
      lastUserIndex = i;
      break;
    }
  }
  if (lastUserIndex < 0) {
    return [...messages];
  }

  return messages.map((message, index) => {
    if (index >= lastUserIndex) {
      return message;
    }
    if (message.role !== 'assistant' || message.status.type !== 'requires-action') {
      return message;
    }
    return stripInteractivePendingFromAssistant(message);
  });
}

function projectHistoryTurns(snapshot: SessionSnapshot, options?: ProjectSessionMessagesOptions): ThreadMessage[] {
  const messages: ThreadMessage[] = [];
  const turnInputs = snapshot.turns.map(turn => ({ input: turn.input ?? [] }));
  let lastAssistantIndex: number | undefined;
  let groupRootIds: string[] = [];
  let sandboxId: string | undefined;

  for (let turnIndex = 0; turnIndex < snapshot.turns.length; turnIndex++) {
    const record = snapshot.turns[turnIndex];
    if (record == null) {
      continue;
    }
    const turnRootIds = record.rootModelMessageIds ?? [];
    sandboxId = record.sandboxId ?? sandboxId;

    if (record.userText !== undefined) {
      groupRootIds = [...turnRootIds];
    } else {
      groupRootIds = [...groupRootIds, ...turnRootIds];
    }

    const turnUpdate = buildTurnUpdateFromFold(snapshot.fold, record, groupRootIds);
    let content = turnUpdate.content;

    const subsequentDecisions = collectSubsequentApprovalDecisions(turnInputs, turnIndex);
    if (subsequentDecisions.size > 0) {
      content = applyApprovalDecisionsToContent(content, subsequentDecisions);
    }

    const subsequentResponses = collectSubsequentToolResponses(turnInputs, turnIndex);
    if (subsequentResponses.size > 0) {
      content = applyStagedResponsesToContent(content, subsequentResponses);
    }

    const currentResponses = collectToolResponsesFromTurnInput(record.input);
    if (currentResponses.size > 0) {
      content = applyStagedResponsesToContent(content, currentResponses);
    }

    const currentDecisions = collectApprovalDecisionsFromTurnInput(record.input);
    if (currentDecisions.size > 0) {
      content = applyApprovalDecisionsToContent(content, currentDecisions);
    }

    const { status, custom: baseCustom } = resolveProjectedRequiredActionState(turnUpdate, content, record);
    // Continuation turns fold into the previous assistant message and overwrite this custom,
    // so a folded message reports the latest turn that contributed to it — the one whose
    // sandbox wrote the newest artifacts.
    const custom = {
      ...baseCustom,
      [MESSAGE_CUSTOM_KEY.TURN_ID]: record.id,
      ...(sandboxId != null ? { [MESSAGE_CUSTOM_KEY.SANDBOX_ID]: sandboxId } : {}),
      ...(record.state.status === TURN_STATUS.CANCELLED
        ? { [CANCELLATION_REASON_CUSTOM_KEY]: record.state.reason }
        : {}),
    };
    const assistantCreatedAt =
      record.state.status === TURN_STATUS.RUNNING
        ? record.createdAt
        : record.state.status === TURN_STATUS.PAUSED
          ? record.createdAt
          : record.state.completedAt;
    const replaceAssistantCreatedAt = record.state.status !== TURN_STATUS.RUNNING;

    if (record.userText !== undefined) {
      messages.push(buildUserMessageFromTurnInput(record.id, record.input, record.createdAt, options));

      if (record.state.status === TURN_STATUS.RUNNING) {
        if (content.length > 0) {
          messages.push(
            buildAssistantMessage(
              record.id,
              content,
              assistantCreatedAt,
              status,
              custom,
              options,
              replaceAssistantCreatedAt,
            ),
          );
        }
        break;
      }

      // Includes empty cancelled/error turns so the terminal state is visible.
      if (shouldEmitTerminalAssistant(record.state, content)) {
        messages.push(
          buildAssistantMessage(
            record.id,
            content,
            assistantCreatedAt,
            status,
            custom,
            options,
            replaceAssistantCreatedAt,
          ),
        );
        lastAssistantIndex = messages.length - 1;
      } else {
        // New user group with no assistant of its own — do not let a later empty
        // cancelled/error continuation fold into a prior group's assistant.
        lastAssistantIndex = undefined;
      }
    } else if (shouldEmitTerminalAssistant(record.state, content) && lastAssistantIndex != null) {
      if (record.state.status === TURN_STATUS.RUNNING) {
        break;
      }
      const existing = messages[lastAssistantIndex];
      if (existing?.role !== 'assistant') {
        continue;
      }
      messages[lastAssistantIndex] = {
        ...existing,
        content,
        status,
        createdAt: resolveCreatedAt(existing.id, new Date(assistantCreatedAt), options, true),
        metadata: {
          ...existing.metadata,
          custom,
        },
      };
    } else if (record.state.status === TURN_STATUS.RUNNING) {
      break;
    }
  }

  return messages;
}

export function projectSessionMessages(
  snapshot: SessionSnapshot,
  options?: ProjectSessionMessagesOptions,
): ThreadMessage[] {
  let messages = projectHistoryTurns(snapshot, options);

  if (snapshot.pendingUser != null) {
    messages.push(
      buildUserMessageFromTurnInput(
        snapshot.pendingUser.turnId,
        [{ type: EVENT_TYPE.USER_MESSAGE, content: snapshot.pendingUser.content }],
        snapshot.pendingUser.createdAt,
        options,
      ),
    );
  }

  if (snapshot.activeStream != null) {
    const { turnId, update, segmentStatus } = snapshot.activeStream;
    // Content-only subscribe yields after a partial approval look "open" but the
    // tip is still paused — rebuild so remaining approvals keep requires-action.
    const tipStillPaused = snapshot.runningTurn?.state.status === TURN_STATUS.PAUSED;
    const resolvedUpdate =
      segmentStatus === STREAM_SEGMENT_STATUS.OPEN && !tipStillPaused ? update : projectActiveStreamUpdate(snapshot);
    const last = messages.at(-1);
    const existingAssistant =
      last?.role === 'assistant' && last.metadata.custom[MESSAGE_CUSTOM_KEY.TURN_ID] === turnId ? last : undefined;
    const assistantMessage = turnStreamUpdateToAssistantMessage(turnId, resolvedUpdate, existingAssistant, options);
    messages =
      existingAssistant != null ? [...messages.slice(0, -1), assistantMessage] : [...messages, assistantMessage];
  }

  return abandonSupersededPausedMessages(applyRequiredActionsOverlayToMessages(messages, snapshot.requiredActions));
}

const DEFAULT_LIST_EVENTS_CONCURRENCY = 5;

export async function buildSnapshotFromSession(
  server: AgentChatServer,
  sessionId: string,
  concurrency: number = DEFAULT_LIST_EVENTS_CONCURRENCY,
): Promise<SessionSnapshot> {
  // Session listEvents already folds the open tip. Merge any newer tip events
  // via listTurnEvents, then attribute uncommitted root ids — a beforeCount
  // slice is empty when listEvents already ingested the tip.
  const snapshot = await buildSnapshotFromSessionEvents(server, sessionId);
  if (snapshot.runningTurn == null) {
    return snapshot;
  }

  const turn = snapshot.runningTurn;
  if (snapshot.turns.some(existing => existing.id === turn.id)) {
    const snapshotWithoutPendingUser = { ...snapshot };
    delete snapshotWithoutPendingUser.pendingUser;
    return replaceSessionSnapshot(snapshotWithoutPendingUser, {
      runningTurn: turn,
      unstable_resume: true,
      groupRootBaseline: computeGroupRootBaseline(snapshot.turns),
    });
  }

  const eventArrays = await fetchAllTurnEventsWithConcurrency(server, sessionId, [turn], concurrency);
  const tipEvents = eventArrays[0] ?? [];
  ingestCollectedEventsIntoFold(snapshot.fold, tipEvents, turn.id);
  applyUserToolResponsesToFold(snapshot.fold, turn.input ?? []);

  const sandboxEvent = tipEvents.find(
    (event): event is Extract<TurnEvent, { type: 'sandbox.created' }> => event.type === 'sandbox.created',
  );
  const turns = [
    ...snapshot.turns,
    {
      ...turnToSessionRecord(turn),
      rootModelMessageIds: rootModelMessageIdsForOpenTip(snapshot),
      ...(sandboxEvent?.sandboxId != null ? { sandboxId: sandboxEvent.sandboxId } : {}),
    },
  ];

  // Hydrated in-flight content lives in `turns` / `fold` now — drop the
  // reconnect seed so projection does not duplicate the user bubble.
  const snapshotWithoutPendingUser = { ...snapshot };
  delete snapshotWithoutPendingUser.pendingUser;
  return replaceSessionSnapshot(snapshotWithoutPendingUser, {
    turns,
    runningTurn: turn,
    unstable_resume: true,
    groupRootBaseline: computeGroupRootBaseline(turns),
  });
}

function droppedRootMessageIds(snapshot: SessionSnapshot, keptTurnIds: ReadonlySet<string>): Set<string> {
  const dropped = new Set<string>();
  for (const turn of snapshot.turns) {
    if (keptTurnIds.has(turn.id)) {
      continue;
    }
    for (const messageId of turn.rootModelMessageIds ?? []) {
      dropped.add(messageId);
    }
  }
  for (const [messageId, messageTurnId] of snapshot.fold.modelMessageTurnIds) {
    if (!keptTurnIds.has(messageTurnId)) {
      dropped.add(messageId);
    }
  }
  return dropped;
}

function rootEventBelongsToDroppedTurn(
  event: TurnEvent,
  droppedMessageIds: ReadonlySet<string>,
  droppedToolCallIds: ReadonlySet<string>,
): boolean {
  if (event.type === EVENT_TYPE.TOOL_APPROVAL_REQUIRED || event.type === EVENT_TYPE.TOOL_RESPONSE_REQUIRED) {
    // A Code Mode card has no source model message, so it lives and dies with the sandbox exec
    // whose script raised it rather than with a message of its own.
    if (event.type === EVENT_TYPE.TOOL_APPROVAL_REQUIRED && event.sandboxSourceToolCallId != null) {
      return droppedToolCallIds.has(event.sandboxSourceToolCallId);
    }
    return event.toolCalls.some(
      call =>
        (isPendingApprovalToolCallRef(call) && droppedMessageIds.has(call.sourceEventId)) ||
        droppedToolCallIds.has(call.id),
    );
  }
  if (
    event.type === EVENT_TYPE.TOOL_RESPONSE ||
    event.type === EVENT_TYPE.USER_TOOL_APPROVAL ||
    event.type === EVENT_TYPE.USER_TOOL_RESPONSE
  ) {
    return droppedToolCallIds.has(event.toolCallId);
  }
  return false;
}

/** Drop a retried turn's root messages and the sub-agent threads hanging off them. */
function stripDroppedTurnsFromFold(fold: PeerThreadFoldState, droppedMessageIds: ReadonlySet<string>): void {
  if (droppedMessageIds.size === 0) {
    return;
  }
  const root = fold.threads.get(ROOT_THREAD_ID);
  const droppedToolCallIds = new Set<string>();
  if (root != null) {
    for (const messageId of droppedMessageIds) {
      const event = root.events.get(messageId);
      if (event?.type !== EVENT_TYPE.MODEL_MESSAGE) {
        continue;
      }
      for (const call of event.toolCalls ?? []) {
        droppedToolCallIds.add(call.id);
      }
    }
    for (const event of root.events.values()) {
      if (event.type !== EVENT_TYPE.TOOL_APPROVAL_REQUIRED && event.type !== EVENT_TYPE.TOOL_RESPONSE_REQUIRED) {
        continue;
      }
      const execDropped =
        event.type === EVENT_TYPE.TOOL_APPROVAL_REQUIRED &&
        event.sandboxSourceToolCallId != null &&
        droppedToolCallIds.has(event.sandboxSourceToolCallId);
      for (const call of event.toolCalls) {
        if (execDropped || (isPendingApprovalToolCallRef(call) && droppedMessageIds.has(call.sourceEventId))) {
          droppedToolCallIds.add(call.id);
        }
      }
    }
  }

  const droppedThreads = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [threadId, link] of fold.threadParents) {
      if (droppedThreads.has(threadId)) {
        continue;
      }
      const hangsOffDroppedRootTool = link.parentThreadId === ROOT_THREAD_ID && droppedToolCallIds.has(link.toolCallId);
      if (hangsOffDroppedRootTool || droppedThreads.has(link.parentThreadId)) {
        droppedThreads.add(threadId);
        changed = true;
      }
    }
  }

  for (const threadId of droppedThreads) {
    const bucket = fold.threads.get(threadId);
    if (bucket != null) {
      for (const messageId of bucket.modelMessageIds) {
        fold.modelMessageTurnIds.delete(messageId);
      }
    }
    fold.threads.delete(threadId);
    fold.threadParents.delete(threadId);
  }

  if (root == null) {
    return;
  }

  root.modelMessageIds = root.modelMessageIds.filter(id => !droppedMessageIds.has(id));
  for (const messageId of droppedMessageIds) {
    root.events.delete(messageId);
    fold.modelMessageTurnIds.delete(messageId);
  }
  const staleEventIds: string[] = [];
  for (const [eventId, event] of root.events) {
    if (rootEventBelongsToDroppedTurn(event, droppedMessageIds, droppedToolCallIds)) {
      staleEventIds.push(eventId);
    }
  }
  for (const eventId of staleEventIds) {
    root.events.delete(eventId);
  }
  for (const toolCallId of droppedToolCallIds) {
    root.pendingApprovals.delete(toolCallId);
    root.pendingResponses.delete(toolCallId);
    root.approvalDecisions.delete(toolCallId);
    root.toolResults.delete(toolCallId);
    root.toolResultCreatedAt.delete(toolCallId);
  }
}

/**
 * Turns on the parent chain of `parentId`, including that parent.
 * The parent itself must be loaded. When the window starts below it and older
 * pages remain, the rest of the chain is still on the session's history pages,
 * so the walk stops there. `null` otherwise, so the caller refetches from the server.
 */
function keptTurnsThroughParent(
  turns: readonly SessionTurnRecord[],
  parentId: string | null,
  hasOlderHistory: boolean,
): SessionTurnRecord[] | null {
  if (parentId == null) {
    return [];
  }
  const turnsById = new Map(turns.map(turn => [turn.id, turn]));
  if (!turnsById.has(parentId)) {
    return null;
  }
  const chain: SessionTurnRecord[] = [];
  const seen = new Set<string>();
  let cursor: string | null = parentId;
  while (cursor != null) {
    if (seen.has(cursor)) {
      return null;
    }
    seen.add(cursor);
    const turn = turnsById.get(cursor);
    if (turn == null) {
      return hasOlderHistory ? chain.reverse() : null;
    }
    const parent = sessionRecordPreviousTurnId(turn.previousTurnId);
    if (parent === undefined) {
      return null;
    }
    chain.push(turn);
    cursor = parent;
  }
  chain.reverse();
  return chain;
}

export function loadedRetriedTurnParent(snapshot: SessionSnapshot, turnId: string): string | null | undefined {
  const record = snapshot.turns.find(turn => turn.id === turnId);
  const running = snapshot.runningTurn?.id === turnId ? snapshot.runningTurn : undefined;
  if (record == null && running == null) {
    return undefined;
  }
  if (record?.previousTurnId !== undefined) {
    return sessionRecordPreviousTurnId(record.previousTurnId);
  }
  if (running != null) {
    return sessionRecordPreviousTurnId(running.previousTurnId);
  }
  return undefined;
}

/**
 * Rewinds a snapshot that already holds the retried turn and its parent.
 * Returns null when the parent id or the parent transcript is not loaded.
 * `previousTurnId` is `"none"` for a root retry.
 */
export function rewindLoadedSnapshotThroughTurn(
  snapshot: SessionSnapshot,
  turnId: string,
): { snapshot: SessionSnapshot; previousTurnId: string } | null {
  const parentId = loadedRetriedTurnParent(snapshot, turnId);
  if (parentId === undefined) {
    return null;
  }
  const kept = keptTurnsThroughParent(snapshot.turns, parentId, snapshot.historyPagination?.hasOlder === true);
  if (kept == null) {
    return null;
  }
  const keptTurnIds = new Set(kept.map(turn => turn.id));
  const fold = prependFoldState(new PeerThreadFoldState(), snapshot.fold);
  stripDroppedTurnsFromFold(fold, droppedRootMessageIds(snapshot, keptTurnIds));
  const rewound = replaceSessionSnapshot(snapshot, {
    fold,
    turns: kept,
    requiredActions: emptyRequiredActionsOverlay(),
    ...(snapshot.historyEvents != null
      ? { historyEvents: snapshot.historyEvents.filter(item => keptTurnIds.has(item.turnId)) }
      : {}),
  });
  delete rewound.runningTurn;
  delete rewound.activeStream;
  delete rewound.pendingUser;
  delete rewound.pendingMcpAuth;
  delete rewound.groupRootBaseline;
  delete rewound.unstable_resume;
  return {
    snapshot: rewound,
    previousTurnId: parentId ?? 'none',
  };
}

/**
 * Rebuilds the conversation through `anchorTurnId`, including that turn.
 * The server follows parent links from the anchor, so turns from abandoned
 * branches are excluded. Only the newest window is loaded; older turns arrive
 * through `historyPagination` (`prependOlderSessionHistory`). A null anchor
 * represents an empty conversation.
 */
export async function buildSnapshotThroughTurn(
  server: AgentChatServer,
  sessionId: string,
  anchorTurnId: string | null,
): Promise<SessionSnapshot> {
  if (anchorTurnId == null) {
    return createEmptySessionSnapshot();
  }
  const window = await fetchSessionEventsWindow(server, sessionId, { lastTurnId: anchorTurnId });
  const snapshot = createEmptySessionSnapshot();
  ingestSessionEventsIntoSnapshot(snapshot, window.itemsAsc);
  return replaceSessionSnapshot(snapshot, {
    historyEvents: window.itemsAsc,
    historyPagination: toHistoryPagination(window),
  });
}

/**
 * Resolves `previousTurnId` for edit/retry of `turnId` from the turn's own
 * parent pointer (`"none"` for roots). Independent of listTurns order.
 */
export async function resolveGatewayBranchPreviousTurnIdForTurn(
  server: AgentChatServer,
  sessionId: string,
  turnId: string,
): Promise<string> {
  const turn = await server.getTurn({ sessionId, turnId });
  return turn.previousTurnId ?? 'none';
}

export async function buildTurnAssistantContent(
  server: AgentChatServer,
  sessionId: string,
  turn: Pick<Turn, 'id' | 'state'>,
  foldState?: PeerThreadFoldState,
): Promise<AssistantContentPart[]> {
  const state = foldState ?? new PeerThreadFoldState();
  const beforeCount = state.threads.get(ROOT_THREAD_ID)?.modelMessageIds.length ?? 0;
  await ingestTurnEventsIntoFold(server, sessionId, turn.id, state);
  const afterIds = state.threads.get(ROOT_THREAD_ID)?.modelMessageIds ?? [];
  const rootModelMessageIds = afterIds.slice(beforeCount);
  return buildTurnUpdateFromFold(state, turn, rootModelMessageIds).content;
}

export async function convertTurnsToThreadMessages(
  server: AgentChatServer,
  sessionId: string,
): Promise<ConvertTurnsResult> {
  const snapshot = await buildSnapshotFromSession(server, sessionId);
  const messages = projectSessionMessages(snapshot, { attachmentSessionId: sessionId });

  return {
    messages,
    foldState: snapshot.fold,
    ...(snapshot.runningTurn != null
      ? {
          runningTurn: snapshot.runningTurn,
          unstable_resume: true,
        }
      : {}),
  };
}

export function getTurnMessageContent(message: AppendMessage): string {
  const parts: string[] = [];
  for (const part of message.content) {
    if (part.type === 'text') {
      parts.push(part.text);
    }
  }
  const text = parts.join('\n').trim();
  if (!text) {
    throw new Error('User message must contain text content.');
  }
  return text;
}

type UserMessageContentItem = Exclude<CreateTurnUserMessageContent, string>[number];
type FileContent = Extract<UserMessageContentItem, { type: 'file' }>;
type TextContent = Extract<UserMessageContentItem, { type: 'text' }>;
type StoredUserMessageContentItem = Exclude<UserMessageContent, string>[number];

function toFileDataUri(data: string, mimeType: string): string {
  // FileContent expects a data URI (`data:<mime>;base64,<payload>`).
  // Attachment adapters typically already produce one via FileReader.readAsDataURL;
  // only wrap bare base64 payloads.
  if (data.startsWith('data:')) {
    return data;
  }
  return `data:${mimeType};base64,${data}`;
}

function toFileContent(name: string, data: string, mimeType: string): FileContent {
  return {
    type: 'file',
    name,
    data: toFileDataUri(data, mimeType),
  };
}

type ArtifactContent = Extract<UserMessageContentItem, { type: 'artifact' }>;

/**
 * Builds the gateway turn input content from a composer message, forwarding
 * attachments as SDK `FileContent` / artifact parts. Mirrors how assistant-ui
 * surfaces attachment content on `message.attachments[].content`.
 */
export function buildUserMessageContent(message: AppendMessage): CreateTurnUserMessageContent {
  const items: UserMessageContentItem[] = [];

  for (const part of message.content) {
    switch (part.type) {
      case 'text':
        if (part.text.trim().length > 0) {
          const textPart: TextContent = { type: 'text', text: part.text };
          items.push(textPart);
        }
        break;
      case 'image':
        items.push(toFileContent(part.filename ?? 'image', part.image, 'image/png'));
        break;
      case 'file':
        if (part.mimeType === ARTIFACT_ATTACHMENT_MIME_TYPE) {
          items.push({
            type: 'artifact',
            artifactId: part.data,
            name: part.filename ?? 'artifact',
          });
        } else {
          items.push(toFileContent(part.filename ?? 'file', part.data, part.mimeType));
        }
        break;
      default:
        break;
    }
  }

  for (const attachment of message.attachments ?? []) {
    const artifact = parseArtifactAttachment(attachment);
    if (artifact != null) {
      const artifactPart: ArtifactContent = {
        type: 'artifact',
        artifactId: artifact.artifactId,
        name: artifact.name,
      };
      items.push(artifactPart);
      continue;
    }
    for (const part of attachment.content) {
      switch (part.type) {
        case 'image':
          items.push(toFileContent(attachment.name, part.image, 'image/png'));
          break;
        case 'file':
          items.push(toFileContent(attachment.name, part.data, part.mimeType));
          break;
        default:
          break;
      }
    }
  }

  const hasAttachment = items.some(item => item.type === 'file' || item.type === 'artifact');
  if (!hasAttachment) {
    // Text-only: keep the string form and the non-empty invariant.
    return getTurnMessageContent(message);
  }
  return items;
}

/** Derives display text from gateway user-message content (drops file parts). */
export function userMessageContentToText(content: UserMessageContent | CreateTurnUserMessageContent): string {
  if (typeof content === 'string') {
    return content;
  }
  return content
    .flatMap(item => (item.type === 'text' ? [item.text] : []))
    .join('\n')
    .trim();
}

/** Strips the `-user` suffix from a projected user message id to recover the turn id. */
export function parseTurnIdFromMessageId(messageId: string): string {
  return messageId.endsWith(MESSAGE_ID_SUFFIX.USER) ? messageId.slice(0, -MESSAGE_ID_SUFFIX.USER.length) : messageId;
}

/** Parent turn id for branching before `turnId`; `null` when editing the first turn. */
export function resolveBranchPreviousTurnId(turns: readonly SessionTurnRecord[], turnId: string): string | null {
  const turnIndex = turns.findIndex(turn => turn.id === turnId);
  if (turnIndex <= 0) {
    return null;
  }
  return turns[turnIndex - 1]?.id ?? null;
}

/** Extracts edited text from an assistant-ui append message (text parts only). */
export function extractEditedText(message: AppendMessage): string {
  return getTurnMessageContent(message);
}

/** Original gateway user-message content from a turn record (for reset). */
export function extractTurnUserMessageContent(
  input: (TurnInputItem | CreateTurnUserMessage)[] | undefined,
): CreateTurnUserMessageContent {
  for (const item of input ?? []) {
    if (item.type === EVENT_TYPE.USER_MESSAGE) {
      return typeof item.content === 'string' ? item.content : item.content.map(toCreateTurnContentPart);
    }
  }
  return '';
}

function toCreateTurnContentPart(part: StoredUserMessageContentItem | UserMessageContentItem): UserMessageContentItem {
  if (part.type === 'attachment') {
    return { type: 'attachment', attachmentId: part.attachmentId };
  }
  return part;
}

/**
 * Builds resubmit content for a text-only edit: replaces text with `editedText`
 * while preserving original file, artifact, and stored attachment parts.
 */
export function buildEditedUserMessageContent(
  editedText: string,
  originalInput: TurnInputItem[] | undefined,
): CreateTurnUserMessageContent {
  const attachedParts: UserMessageContentItem[] = [];
  for (const item of originalInput ?? []) {
    if (item.type !== EVENT_TYPE.USER_MESSAGE) {
      continue;
    }
    const content = item.content;
    if (typeof content === 'string') {
      continue;
    }
    for (const part of content) {
      if (part.type === 'file' || part.type === 'artifact' || part.type === 'attachment') {
        attachedParts.push(toCreateTurnContentPart(part));
      }
    }
  }

  if (attachedParts.length === 0) {
    return editedText;
  }

  const items: UserMessageContentItem[] = [];
  if (editedText.trim().length > 0) {
    items.push({ type: 'text', text: editedText });
  }
  items.push(...attachedParts);
  return items;
}

function buildMcpAuthUpdate(
  pendingMcpAuth: McpAuthRequiredEvent,
  foldState: PeerThreadFoldState,
  groupRootBaseline?: readonly string[],
): TurnStreamUpdate {
  const ids = rootIdsForStream(foldState, groupRootBaseline);
  const { parts: base, ...grouping } = buildRootAssistantFoldForIds(foldState, ids);
  return withToolCallGrouping(
    {
      content: [...base, ...buildMcpAuthTextParts()],
      status: mcpAuthAssistantStatus(),
      metadata: { custom: mcpAuthMessageCustom(pendingMcpAuth.mcpServers) },
    },
    grouping,
  );
}

/** SSE body ended without `turn.done` or a pause — subscribe-retry. */
export class TurnStreamDisconnectedError extends Error {
  constructor(message = 'Turn stream closed before turn.done') {
    super(message);
    this.name = 'TurnStreamDisconnectedError';
  }
}

export async function* streamTurnEvents(
  stream: AsyncIterable<TurnStreamData>,
  foldState: PeerThreadFoldState,
  groupRootBaseline?: readonly string[],
  onTurnIdAvailable?: (turnId: string, previousTurnId?: string | null) => void,
  onSequenceNumber?: (sequenceNumber: number) => void,
  onSubscribeCursor?: (cursor: TurnSubscribeCursor) => void,
  turnId?: string,
): AsyncGenerator<TurnStreamUpdate> {
  let pendingMcpAuth: McpAuthRequiredEvent | undefined;
  let activeTurnId = turnId;
  let sandboxId: string | undefined;
  let sandboxIdYielded = false;

  const withSandbox = (update: TurnStreamUpdate): TurnStreamUpdate => {
    if (sandboxId == null) {
      return update;
    }
    return {
      ...update,
      metadata: {
        ...update.metadata,
        custom: { ...update.metadata?.custom, [MESSAGE_CUSTOM_KEY.SANDBOX_ID]: sandboxId },
      },
    };
  };

  const buildRequiredActionUpdate = (): TurnStreamUpdate => {
    const approvalThreadId = findFirstPendingApprovalThreadId(foldState);
    const responseThreadId = findFirstPendingResponseThreadId(foldState);
    // Prefer tool approval / ask-user over MCP auth when both are pending so the
    // composer shows "N tools need your input" first; Connect waits until those clear.
    // Stash MCP metadata anyway so approving the last tool can reveal Connect
    // immediately (optimistic overlay) instead of after the next running/pause SSE.
    if (approvalThreadId != null || responseThreadId != null) {
      const custom: Record<string, unknown> = {
        ...(pendingMcpAuth != null ? mcpAuthMessageCustom(pendingMcpAuth.mcpServers) : {}),
      };
      if (approvalThreadId != null) {
        Object.assign(custom, toolApprovalMessageCustom(approvalThreadId));
      }
      if (responseThreadId != null) {
        Object.assign(custom, toolResponseMessageCustom(responseThreadId));
      }
      return buildRootContentUpdate(foldState, groupRootBaseline, {
        status: approvalThreadId != null ? toolApprovalStatus() : toolResponseStatus(),
        metadata: { custom },
      });
    }

    if (pendingMcpAuth != null) {
      return buildMcpAuthUpdate(pendingMcpAuth, foldState, groupRootBaseline);
    }

    return buildRootContentUpdate(foldState, groupRootBaseline);
  };

  /** Partial approvals: BE may echo user.tool_approval without another turn.update. */
  const foldStillNeedsUserInput = (): boolean =>
    pendingMcpAuth != null ||
    findFirstPendingApprovalThreadId(foldState) != null ||
    findFirstPendingResponseThreadId(foldState) != null;

  // Authoritative turn.update status. Content events must not invent paused just
  // because a sibling prompt is still open after the orchestrator resumed.
  let lastTurnLifecycleStatus: typeof TURN_STATUS.RUNNING | typeof TURN_STATUS.PAUSED | undefined;

  const requiredActionTurnState = (): { status: typeof TURN_STATUS.RUNNING | typeof TURN_STATUS.PAUSED } => ({
    status: lastTurnLifecycleStatus ?? TURN_STATUS.PAUSED,
  });

  const withSequence = (update: TurnStreamUpdate, sequenceNumber: number | undefined): TurnStreamUpdate =>
    sequenceNumber === undefined ? update : { ...update, sequenceNumber };

  const yieldContentOrRequiredAction = (sequenceNumber: number | undefined): TurnStreamUpdate => {
    if (foldStillNeedsUserInput()) {
      return withSequence(
        {
          ...buildRequiredActionUpdate(),
          turnState: requiredActionTurnState(),
        },
        sequenceNumber,
      );
    }
    return withSequence(buildRootContentUpdate(foldState, groupRootBaseline), sequenceNumber);
  };

  let yieldedPaused = false;
  let lastSequenceNumber: number | undefined;

  for await (const data of stream) {
    if (data.sequenceNumber !== undefined) {
      lastSequenceNumber = data.sequenceNumber;
      onSequenceNumber?.(data.sequenceNumber);
    }
    const event = data.event;
    if (event.type === EVENT_TYPE.TURN_CREATED) {
      activeTurnId = event.turnId;
    }
    if ('id' in event && typeof event.id === 'string') {
      // Running alone does not answer MCP auth: another sub-agent can resume
      // while this thread still needs Connect. Only continue / done end it.
      const endsMcpAuthPrompt = event.type === EVENT_TYPE.USER_MCP_AUTH_CONTINUE || event.type === EVENT_TYPE.TURN_DONE;
      // Resume replays from mcp.auth_required until the prompt is answered. A later
      // paused update must not move the cursor past it: a fresh fold would lose the prompt.
      if (pendingMcpAuth == null || event.type === EVENT_TYPE.MCP_AUTH_REQUIRED || endsMcpAuthPrompt) {
        onSubscribeCursor?.(subscribeCursorForEvent(event, earliestOpenModelMessageId(foldState, activeTurnId)));
      }
    }

    if (event.type === EVENT_TYPE.TURN_CREATED) {
      onTurnIdAvailable?.(event.turnId, event.previousTurnId);
      continue;
    }

    if (event.type === EVENT_TYPE.SANDBOX_CREATED) {
      sandboxId = event.sandboxId;
      continue;
    }

    if (event.type === EVENT_TYPE.MCP_AUTH_REQUIRED) {
      pendingMcpAuth = event;
      continue;
    }

    if (event.type === EVENT_TYPE.USER_MCP_AUTH_CONTINUE) {
      pendingMcpAuth = undefined;
      ingestStreamEvent(foldState, event, activeTurnId);
      continue;
    }

    if (event.type === EVENT_TYPE.TURN_UPDATE) {
      if (event.state.status === TURN_STATUS.RUNNING) {
        lastTurnLifecycleStatus = TURN_STATUS.RUNNING;
        // Approving one sub-agent resumes the turn while a sibling may still need
        // MCP auth (or another approval). Keep required-action chrome until continue.
        if (foldStillNeedsUserInput()) {
          yield withSandbox(
            withSequence(
              {
                ...buildRequiredActionUpdate(),
                turnState: { status: TURN_STATUS.RUNNING },
              },
              data.sequenceNumber,
            ),
          );
        } else {
          yield withSandbox(
            withSequence(
              buildRootContentUpdate(foldState, groupRootBaseline, {
                status: runningAssistantStatus(),
                turnState: { status: TURN_STATUS.RUNNING },
              }),
              data.sequenceNumber,
            ),
          );
        }
        continue;
      }

      lastTurnLifecycleStatus = TURN_STATUS.PAUSED;
      // Pause is in-stream: the same SSE continues through apply-only echoes,
      // turn.update running, and turn.done. Do not detach the consumer.
      yield withSandbox(
        withSequence(
          {
            ...buildRequiredActionUpdate(),
            turnState: { status: TURN_STATUS.PAUSED },
          },
          data.sequenceNumber,
        ),
      );
      yieldedPaused = true;
      continue;
    }

    if (event.type === EVENT_TYPE.TURN_DONE) {
      retireHarnessApprovals(foldState);
      // Live cancel: stash wire reason for UI banner and mark open sub-agents cancelled.
      if (event.state.status === TURN_STATUS.CANCELLED) {
        const previousParentTerminal = foldState.parentTerminalStatus;
        foldState.parentTerminalStatus = 'cancelled';
        try {
          yield withSandbox(
            withSequence(
              buildRootContentUpdate(foldState, groupRootBaseline, {
                status: assistantStatusFromTurnState(event.state),
                metadata: { custom: { [CANCELLATION_REASON_CUSTOM_KEY]: event.state.reason } },
                turnState: event.state,
              }),
              data.sequenceNumber,
            ),
          );
        } finally {
          foldState.parentTerminalStatus = previousParentTerminal;
        }
        return;
      }
      // turn.done is the only successful terminal boundary. Do not wait for
      // the transport body to close because resumable subscriptions may linger.
      // Yield error/complete state (HITL) rather than throwing — reconnect must
      // not subscribe-retry a terminal turn; callers read `turnState` / status.
      yield withSandbox(
        withSequence(
          buildRootContentUpdate(foldState, groupRootBaseline, {
            status: assistantStatusFromTurnState(event.state),
            turnState: event.state,
          }),
          data.sequenceNumber,
        ),
      );
      return;
    }

    if (!ingestStreamEvent(foldState, event, activeTurnId)) {
      continue;
    }

    if (buildRootContentUpdate(foldState, groupRootBaseline).content.length > 0) {
      if (sandboxId != null) {
        sandboxIdYielded = true;
      }
      yield withSandbox(yieldContentOrRequiredAction(data.sequenceNumber));
    }
  }

  if (foldStillNeedsUserInput()) {
    // Subscribe can end after a partial user.tool_approval with no turn.update.
    if (!yieldedPaused) {
      yield withSandbox({
        ...buildRequiredActionUpdate(),
        ...(lastSequenceNumber != null ? { sequenceNumber: lastSequenceNumber } : {}),
        turnState: requiredActionTurnState(),
      });
    }
    return;
  }

  if (sandboxId != null && !sandboxIdYielded) {
    // The sandbox id has not ridden on a content yield yet. Surface it, then
    // still treat the closed body as a disconnect so subscribe-retry continues.
    yield withSandbox(buildRootContentUpdate(foldState, groupRootBaseline));
  }

  // SSE ended without turn.done or a pause. A sandbox-only prefix is not terminal.
  throw new TurnStreamDisconnectedError();
}

export function turnStreamUpdateToAssistantMessage(
  turnId: string,
  update: TurnStreamUpdate,
  existing?: ThreadMessage,
  options?: ProjectSessionMessagesOptions,
): ThreadMessage {
  const id = existing?.role === 'assistant' ? existing.id : `${turnId}${MESSAGE_ID_SUFFIX.ASSISTANT}`;
  const fallbackCreatedAt = existing?.createdAt ?? new Date();
  return {
    id,
    role: 'assistant',
    content: update.content,
    status: update.status ?? runningAssistantStatus(),
    createdAt: resolveCreatedAt(id, fallbackCreatedAt, options),
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      steps: [],
      custom: {
        ...(existing?.role === 'assistant' ? existing.metadata.custom : {}),
        ...update.metadata?.custom,
        [MESSAGE_CUSTOM_KEY.TURN_ID]: turnId,
      },
    },
  };
}

export function repositoryItemsFromMessages(messages: readonly ThreadMessage[]): ExportedMessageRepositoryItem[] {
  const items: ExportedMessageRepositoryItem[] = [];
  let parentId: string | null = null;
  for (const message of messages) {
    items.push({ parentId, message });
    parentId = message.id;
  }
  return items;
}

export type { ProjectSessionMessagesOptions, SessionSnapshot } from './sessionSnapshot.js';
