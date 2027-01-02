import type { MessageStatus, ThreadMessage } from '@assistant-ui/core';
import {
  ASSISTANT_MESSAGE_STATUS_REASON,
  ASSISTANT_MESSAGE_STATUS_TYPE,
  completeAssistantStatus,
  runningAssistantStatus,
} from './assistantMessageStatus.js';
import {
  APPROVAL_DECISION_STATUS,
  EVENT_TYPE,
  isEventDelta,
  isPendingApprovalToolCallRef,
  TOOL_INFO_TYPE,
  TURN_STATUS,
  type ModelMessageEvent,
  type TerminalTurnState,
  type ThreadContextCompactionFinishedEvent,
  type ThreadContextCompactionStartedEvent,
  type ThreadCreatedEvent,
  type ToolApprovalPolicyItem,
  type ToolCall,
  type ToolResponseRequiredEvent,
  type TurnEvent,
  type TurnStreamingEvent,
} from './server/index.js';

import { parseAskUserQuestionArgs } from './askUserQuestion.js';
import { ROOT_THREAD_ID } from './constants.js';
import { CONTEXT_COMPACTION_DATA_NAME, type ContextCompactionPartData } from './contextCompaction.js';
import { isCreateSubAgentToolCall } from './createSubAgent.js';
import {
  MESSAGE_CUSTOM_KEY,
  toolCallGroupingCustom,
  type CodeModeParents,
  type ParallelToolGroups,
  type SubAgentMessageCustomMetadata,
  type ToolCallGrouping,
} from './messageCustomMetadata.js';
import {
  buildAssistantContent,
  buildHarnessToolCallPart,
  type AssistantContentPart,
  type SdkToolCall,
} from './modelMessageContent.js';
import { mergeStreamEventDelta } from './modelMessageImageContent.js';
import { toolApprovalMessageCustom, toolApprovalStatus } from './toolApproval.js';
import { toolResponseMessageCustom, toolResponseStatus } from './toolResponse.js';

export { ROOT_THREAD_ID } from './constants.js';

type AgentInfo = ThreadCreatedEvent['agentInfo'];

export interface SubAgentCustomMetadata {
  threadId: string;
  title?: string;
  name?: string;
  model?: string;
  input?: string;
}

export interface SubAgentArtifact {
  subAgents: {
    threadId: string;
    title?: string;
    agentInfo?: AgentInfo;
  }[];
}

type ToolCallRef = ToolResponseRequiredEvent['toolCalls'][number];

export interface PendingResponseRef {
  id: string;
  sourceEventId: string;
  /** Turn that opened the question, so a stale turn ending cannot retire a newer turn's prompt. */
  turnId?: string;
  question?: string;
  options?: string[];
}

export interface ApprovalDecisionRef {
  id: string;
  approved: boolean;
  reason?: string;
}

export interface PendingApprovalRef {
  id: string;
  /** Deadline the approval stops being answerable. Absent when the wait is unbounded. */
  expiresAt?: string;
  /** Turn that opened the approval, so a stale turn ending cannot retire a newer turn's prompt. */
  turnId?: string;
}

export interface ThreadBucket {
  events: Map<string, TurnEvent>;
  modelMessageIds: string[];
  toolResults: Map<string, string>;
  /** Server time of the tool result, used to measure how long the call took. */
  toolResultCreatedAt: Map<string, string>;
  pendingApprovals: Map<string, PendingApprovalRef>;
  approvalDecisions: Map<string, ApprovalDecisionRef>;
  pendingResponses: Map<string, PendingResponseRef>;
  /**
   * Tool calls a Code Mode script made, keyed by the approval event that delivered them. No model
   * message names these, so the fold has to keep them to render anything for them.
   */
  harnessToolCalls: Map<string, ToolCall[]>;
  done: boolean;
  /** Failure text from a sub-agent thread that ended in error. */
  error?: string;
  title?: string;
  agentInfo?: AgentInfo;
}

/**
 * Sticky note on the fold while projecting a finished parent turn.
 * Unfinished children copy this so they show cancelled/error instead of running.
 */
export type ParentTerminalStatus = 'cancelled' | 'error';

export interface ThreadParentLink {
  parentThreadId: string;
  toolCallId: string;
}

const isDev =
  typeof process !== 'undefined' && typeof process.env !== 'undefined' && process.env['NODE_ENV'] !== 'production';

function warnUnexpectedRootThread(threadId: string, eventType: string): void {
  if (!isDev) {
    return;
  }
  console.warn(
    `[@truefoundry/trueforge-assistant-ui-runtime] Expected root thread "${ROOT_THREAD_ID}" but received "${threadId}" on ${eventType}.`,
  );
}

function assertRootThreadEvent(threadId: string, eventType: string): void {
  if (threadId === ROOT_THREAD_ID) {
    return;
  }
  if (isDev) {
    throw new Error(
      `[@truefoundry/trueforge-assistant-ui-runtime] Root-looking event ${eventType} arrived on thread "${threadId}" instead of "${ROOT_THREAD_ID}".`,
    );
  }
  warnUnexpectedRootThread(threadId, eventType);
}

/**
 * What the client knows about a turn's running/paused state, kept on the fold so a resubscribe or
 * reconnect continues from it instead of guessing again.
 */
export interface TurnLifecycle {
  /** Last state a `turn.update` reported; absent until one arrives. */
  authoritative: typeof TURN_STATUS.RUNNING | typeof TURN_STATUS.PAUSED | undefined;
  /** We reported paused only because a prompt was pending, with no `turn.update` saying so. */
  inferredPause: boolean;
}

export class PeerThreadFoldState {
  readonly threads = new Map<string, ThreadBucket>();
  /** Keyed by turn id so a superseded stream that is still draining cannot overwrite a newer turn. */
  readonly turnLifecycles = new Map<string, TurnLifecycle>();
  readonly threadParents = new Map<string, ThreadParentLink>();
  /** Which turn produced a model message, so a later turn does not resume from an older shell. */
  readonly modelMessageTurnIds = new Map<string, string>();
  /**
   * POST responses, live replay, and history can expose the same durable event.
   * Delta events deliberately bypass this set because many chunks share an id.
   */
  readonly ingestedEventIds = new Set<string>();
  /** Set only while building content for a cancelled/errored parent turn; cleared after. */
  parentTerminalStatus: ParentTerminalStatus | undefined;
  /** Set only while building a finished turn; later compactions belong to a newer turn. */
  settledTurnCompletedAtMs: number | undefined;

  getOrCreateBucket(threadId: string): ThreadBucket {
    let bucket = this.threads.get(threadId);
    if (bucket == null) {
      bucket = {
        events: new Map(),
        modelMessageIds: [],
        toolResults: new Map(),
        toolResultCreatedAt: new Map(),
        pendingApprovals: new Map(),
        approvalDecisions: new Map(),
        pendingResponses: new Map(),
        harnessToolCalls: new Map(),
        done: false,
      };
      this.threads.set(threadId, bucket);
    }
    return bucket;
  }
}

/**
 * The model the root thread's most recent `model.message` ran on. Messages from older rows may carry no model,
 * so the search continues backward until one does.
 */
export function deriveLastUsedModel(state: PeerThreadFoldState): ModelMessageEvent['model'] {
  const bucket = state.threads.get(ROOT_THREAD_ID);
  if (bucket === undefined) {
    return undefined;
  }
  for (const id of bucket.modelMessageIds.toReversed()) {
    const event = bucket.events.get(id);
    if (event?.type === EVENT_TYPE.MODEL_MESSAGE && event.model !== undefined) {
      return event.model;
    }
  }
  return undefined;
}

/** Pull the human-readable error off a thread.done error state, or a fallback label. */
function threadDoneErrorMessage(state: unknown): string | undefined {
  if (typeof state !== 'object' || state == null) {
    return undefined;
  }
  if (!('status' in state) || state.status !== 'error') {
    return undefined;
  }
  if (!('error' in state)) {
    return 'Sub-agent failed';
  }
  const error = state.error;
  return typeof error === 'string' && error.length > 0 ? error : 'Sub-agent failed';
}

/**
 * Cancel often leaves a noisy "LLM stream aborted" error on the child thread.
 * That is cancel cleanup, not a real sub-agent failure.
 */
export function isAbortShapedThreadError(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  return (
    normalized === 'llm stream aborted' ||
    normalized === 'aborterror' ||
    normalized.includes('stream aborted') ||
    normalized.includes('aborterror')
  );
}

function isTurnScopedEvent(
  message: TurnStreamingEvent,
): message is Extract<
  TurnStreamingEvent,
  { type: typeof EVENT_TYPE.TURN_CREATED | typeof EVENT_TYPE.TURN_UPDATE | typeof EVENT_TYPE.TURN_DONE }
> {
  return (
    message.type === EVENT_TYPE.TURN_CREATED ||
    message.type === EVENT_TYPE.TURN_UPDATE ||
    message.type === EVENT_TYPE.TURN_DONE
  );
}

function ingestEventIntoBucket(bucket: ThreadBucket, message: TurnStreamingEvent, turnId: string | undefined): void {
  if (isTurnScopedEvent(message)) {
    return;
  }

  if (isEventDelta(message)) {
    const base = bucket.events.get(message.id);
    if (base != null) {
      mergeStreamEventDelta(base, message);
    }
    return;
  }

  bucket.events.set(message.id, message);

  if (message.type === EVENT_TYPE.MODEL_MESSAGE) {
    if (!bucket.modelMessageIds.includes(message.id)) {
      bucket.modelMessageIds.push(message.id);
    }
    return;
  }

  if (message.type === EVENT_TYPE.TOOL_RESPONSE) {
    bucket.toolResults.set(message.toolCallId, message.content);
    bucket.toolResultCreatedAt.set(message.toolCallId, message.createdAt);
    bucket.pendingResponses.delete(message.toolCallId);
    // A call that produced a result is no longer waiting on anyone. Code Mode decisions are
    // settled by the host and never echoed as `user.tool_approval`, so the outcome is the only
    // event that retires the card; without this the composer keeps counting it as pending.
    bucket.pendingApprovals.delete(message.toolCallId);
    return;
  }

  if (message.type === EVENT_TYPE.USER_TOOL_APPROVAL) {
    bucket.pendingApprovals.delete(message.toolCallId);
    // A denial finishes the call without a tool.response, so the decision time is its finish time.
    if (message.approval.status === APPROVAL_DECISION_STATUS.DENY) {
      bucket.toolResultCreatedAt.set(message.toolCallId, message.createdAt);
    }
    bucket.approvalDecisions.set(message.toolCallId, {
      id: message.toolCallId,
      approved: message.approval.status === APPROVAL_DECISION_STATUS.ALLOW,
      ...(message.approval.status === APPROVAL_DECISION_STATUS.DENY && message.approval.reason != null
        ? { reason: message.approval.reason }
        : {}),
    });
    return;
  }

  if (message.type === EVENT_TYPE.USER_TOOL_RESPONSE) {
    bucket.toolResults.set(message.toolCallId, message.content);
    bucket.toolResultCreatedAt.set(message.toolCallId, message.createdAt);
    bucket.pendingResponses.delete(message.toolCallId);
    return;
  }

  if (message.type === EVENT_TYPE.TOOL_APPROVAL_REQUIRED) {
    const minted: ToolCall[] = [];
    for (const toolCall of message.toolCalls) {
      bucket.pendingApprovals.set(toolCall.id, {
        id: toolCall.id,
        ...(message.expiresAt == null ? {} : { expiresAt: message.expiresAt }),
        ...(turnId === undefined ? {} : { turnId }),
      });
      if (!isPendingApprovalToolCallRef(toolCall)) {
        minted.push(toolCall);
      }
    }
    if (minted.length > 0) {
      bucket.harnessToolCalls.set(message.id, minted);
    }
    return;
  }

  if (message.type === EVENT_TYPE.TOOL_RESPONSE_REQUIRED) {
    for (const ref of message.toolCalls) {
      const resolved = resolveAskUserQuestionFromBucket(bucket, ref);
      bucket.pendingResponses.set(ref.id, {
        id: ref.id,
        sourceEventId: ref.sourceEventId,
        ...(turnId === undefined ? {} : { turnId }),
        ...(resolved?.question != null ? { question: resolved.question } : {}),
        ...(resolved?.options != null ? { options: resolved.options } : {}),
      });
    }
    return;
  }

  if (message.type === EVENT_TYPE.THREAD_DONE) {
    bucket.done = true;
    if (message.title) {
      bucket.title = message.title;
    }
    // Remember the failure message so the UI can show error instead of complete.
    const errorMessage = threadDoneErrorMessage(message.state);
    if (errorMessage != null) {
      bucket.error = errorMessage;
    }
  }
}

function isContentAffectingEvent(message: TurnStreamingEvent): boolean {
  return (
    message.type === EVENT_TYPE.THREAD_CREATED ||
    message.type === EVENT_TYPE.THREAD_DONE ||
    message.type === EVENT_TYPE.MODEL_MESSAGE ||
    message.type === EVENT_TYPE.MODEL_MESSAGE_DELTA ||
    message.type === EVENT_TYPE.TOOL_RESPONSE ||
    message.type === EVENT_TYPE.TOOL_APPROVAL_REQUIRED ||
    message.type === EVENT_TYPE.TOOL_RESPONSE_REQUIRED ||
    message.type === EVENT_TYPE.USER_TOOL_APPROVAL ||
    message.type === EVENT_TYPE.USER_TOOL_RESPONSE ||
    message.type === EVENT_TYPE.THREAD_SWITCH_MODEL ||
    message.type === 'thread.context_compaction_started' ||
    message.type === 'thread.context_compaction_finished'
  );
}

/** A policy changes no thread content: each call it covers arrives as its own `user.tool_approval`. */
function isFoldNeutralInboundEvent(
  message: TurnStreamingEvent,
): message is Extract<
  TurnStreamingEvent,
  { type: typeof EVENT_TYPE.USER_MCP_AUTH_CONTINUE | typeof EVENT_TYPE.USER_TOOL_APPROVAL_POLICY }
> {
  return message.type === EVENT_TYPE.USER_MCP_AUTH_CONTINUE || message.type === EVENT_TYPE.USER_TOOL_APPROVAL_POLICY;
}

/**
 * Events in emission-time order. Event ids are allocated before the work runs (a
 * model.message id precedes the compaction that runs before it), so insertion
 * order can disagree with `createdAt`; pairing and placement must follow time.
 */
function eventsInTimeOrder(bucket: ThreadBucket): [string, TurnEvent][] {
  return [...bucket.events].sort(([, a], [, b]) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Next model.message id after `fromId` in insertion order, if any. */
function nextModelMessageIdAfter({ bucket, fromId }: { bucket: ThreadBucket; fromId: string }): string | undefined {
  let passed = false;
  for (const [id, event] of eventsInTimeOrder(bucket)) {
    if (!passed) {
      if (id === fromId) {
        passed = true;
      }
      continue;
    }
    if (event.type === 'model.message') {
      return id;
    }
  }
  return undefined;
}

/** Last model.message id before `beforeId` in insertion order, if any. */
function previousModelMessageIdBefore({
  bucket,
  beforeId,
}: {
  bucket: ThreadBucket;
  beforeId: string;
}): string | undefined {
  let previous: string | undefined;
  for (const [id, event] of eventsInTimeOrder(bucket)) {
    if (id === beforeId) {
      return previous;
    }
    if (event.type === 'model.message') {
      previous = id;
    }
  }
  return previous;
}

/**
 * Another compaction started before any model.message, so this attempt was
 * replaced (a steer froze the turn while summarization was still running).
 */
function compactionSupersededBeforeModelMessage({
  bucket,
  startedId,
}: {
  bucket: ThreadBucket;
  startedId: string;
}): boolean {
  let passed = false;
  for (const [id, event] of eventsInTimeOrder(bucket)) {
    if (!passed) {
      if (id === startedId) {
        passed = true;
      }
      continue;
    }
    if (event.type === 'model.message') {
      return false;
    }
    if (event.type === 'thread.context_compaction_started') {
      return true;
    }
  }
  return false;
}

/**
 * The abandoned attempt belongs to the turn that ended around it: the latest
 * start at or before that turn's completion. A later start is the next turn's.
 */
function abandonedCompactionBelongsToSettledTurn({
  bucket,
  startedId,
  settledTurnCompletedAtMs,
}: {
  bucket: ThreadBucket;
  startedId: string;
  settledTurnCompletedAtMs: number | undefined;
}): boolean {
  if (settledTurnCompletedAtMs == null) {
    return false;
  }
  const started = Date.parse(bucket.events.get(startedId)?.createdAt ?? '');
  if (Number.isNaN(started) || started > settledTurnCompletedAtMs) {
    return false;
  }
  let passed = false;
  for (const [id, event] of eventsInTimeOrder(bucket)) {
    if (!passed) {
      if (id === startedId) {
        passed = true;
      }
      continue;
    }
    if (event.type !== 'thread.context_compaction_started') {
      continue;
    }
    const at = Date.parse(event.createdAt);
    if (!Number.isNaN(at) && at <= settledTurnCompletedAtMs) {
      return false;
    }
  }
  return true;
}

/**
 * Whether an event belongs to a model-message scope.
 *
 * Pairs with the next model.message after it. When that model message is in
 * scope, include the event. When there is no following model message yet, it is
 * the live tip: include for an empty scope, or when the scope holds the model
 * message right before it (mid-turn). Events after a settled turn belong to the
 * next turn.
 */
function isInModelMessageScope({
  bucket,
  eventId,
  scopedModelIds,
  settledTurnCompletedAtMs,
}: {
  bucket: ThreadBucket;
  eventId: string;
  scopedModelIds: ReadonlySet<string> | null;
  settledTurnCompletedAtMs: number | undefined;
}): boolean {
  if (scopedModelIds == null) {
    return true;
  }
  const nextModelId = nextModelMessageIdAfter({ bucket, fromId: eventId });
  if (nextModelId != null) {
    return scopedModelIds.has(nextModelId);
  }
  // The fold is session-wide: an event that began after this turn finished is the next turn's.
  const eventAtMs = Date.parse(bucket.events.get(eventId)?.createdAt ?? '');
  if (settledTurnCompletedAtMs != null && eventAtMs > settledTurnCompletedAtMs) {
    return false;
  }
  if (scopedModelIds.size === 0) {
    return true;
  }
  const previousModelId = previousModelMessageIdBefore({ bucket, beforeId: eventId });
  return previousModelId != null && scopedModelIds.has(previousModelId);
}

/**
 * Compaction started events belonging to a model-message scope.
 *
 * A start replaced by a later compaction before any model.message stays on the
 * cancelled or failed turn, so the retry does not draw a second spinner.
 */
function shouldIncludeCompactionStarted({
  bucket,
  startedId,
  scopedModelIds,
  settledTurnCompletedAtMs,
  parentTerminalStatus,
}: {
  bucket: ThreadBucket;
  startedId: string;
  scopedModelIds: ReadonlySet<string> | null;
  settledTurnCompletedAtMs: number | undefined;
  parentTerminalStatus: ParentTerminalStatus | undefined;
}): boolean {
  if (compactionSupersededBeforeModelMessage({ bucket, startedId })) {
    return (
      parentTerminalStatus != null &&
      abandonedCompactionBelongsToSettledTurn({ bucket, startedId, settledTurnCompletedAtMs })
    );
  }
  return isInModelMessageScope({ bucket, eventId: startedId, scopedModelIds, settledTurnCompletedAtMs });
}

function findFinishedForStarted({
  bucket,
  startedId,
}: {
  bucket: ThreadBucket;
  startedId: string;
}): ThreadContextCompactionFinishedEvent | undefined {
  let passed = false;
  for (const [id, event] of eventsInTimeOrder(bucket)) {
    if (!passed) {
      if (id === startedId) {
        passed = true;
      }
      continue;
    }
    if (event.type === 'thread.context_compaction_started') {
      return undefined;
    }
    if (event.type === 'thread.context_compaction_finished') {
      return event;
    }
  }
  return undefined;
}

/**
 * Unfinished compaction (started, no finished) stays `running` only while the
 * thread/turn is still live. Terminal parent/bucket state mirrors
 * `bucketAssistantStatus` so cancel/error does not leave a stuck spinner.
 */
function compactionPartDataFromStarted({
  bucket,
  state,
  started,
}: {
  bucket: ThreadBucket;
  state: PeerThreadFoldState;
  started: ThreadContextCompactionStartedEvent;
}): ContextCompactionPartData {
  const finished = findFinishedForStarted({ bucket, startedId: started.id });
  if (finished != null) {
    return { status: 'complete', started, finished };
  }

  if (state.parentTerminalStatus === 'cancelled') {
    if (!bucket.done || (bucket.error != null && isAbortShapedThreadError(bucket.error))) {
      return { status: 'incomplete', reason: 'cancelled', started };
    }
  }
  if (bucket.error != null) {
    return { status: 'incomplete', reason: 'error', started };
  }
  if (!bucket.done && state.parentTerminalStatus === 'error') {
    return { status: 'incomplete', reason: 'error', started };
  }
  return { status: 'running', started };
}

function compactionPartFromStarted({
  bucket,
  state,
  started,
}: {
  bucket: ThreadBucket;
  state: PeerThreadFoldState;
  started: ThreadContextCompactionStartedEvent;
}): Extract<AssistantContentPart, { type: 'data' }> {
  return {
    type: 'data',
    name: CONTEXT_COMPACTION_DATA_NAME,
    data: compactionPartDataFromStarted({ bucket, state, started }),
  };
}

/** Shell id of the oldest unfinished model message. Pass `turnId` to ignore other turns. */
export function earliestOpenModelMessageId(state: PeerThreadFoldState, turnId?: string): string | undefined {
  let earliest: string | undefined;
  for (const bucket of state.threads.values()) {
    for (const id of bucket.modelMessageIds) {
      if (turnId !== undefined && state.modelMessageTurnIds.get(id) !== turnId) {
        continue;
      }
      const event = bucket.events.get(id);
      if (event?.type !== EVENT_TYPE.MODEL_MESSAGE || event.finishReason != null) {
        continue;
      }
      if (earliest === undefined || id < earliest) {
        earliest = id;
      }
    }
  }
  return earliest;
}

function rememberModelMessageTurn(
  state: PeerThreadFoldState,
  event: { type: string; id: string },
  turnId: string | undefined,
): void {
  if (turnId === undefined || event.type !== EVENT_TYPE.MODEL_MESSAGE) {
    return;
  }
  state.modelMessageTurnIds.set(event.id, turnId);
}

/** A finished message already holds its full arguments. Replaying its shell would truncate them. */
function isFinishedModelMessage(state: PeerThreadFoldState, message: TurnStreamingEvent): boolean {
  if (message.type !== EVENT_TYPE.MODEL_MESSAGE) {
    return false;
  }
  const existing = state.threads.get(message.threadId)?.events.get(message.id);
  return existing?.type === EVENT_TYPE.MODEL_MESSAGE && existing.finishReason != null;
}

export function ingestStreamEvent(state: PeerThreadFoldState, message: TurnStreamingEvent, turnId?: string): boolean {
  rememberModelMessageTurn(state, message, turnId);
  if (message.type === EVENT_TYPE.MCP_AUTH_REQUIRED || isTurnScopedEvent(message)) {
    return false;
  }

  if (!isEventDelta(message)) {
    if (state.ingestedEventIds.has(message.id)) {
      // Inclusive resume replays an unfinished shell so later deltas rebuild it.
      // A finished message already has its full tool arguments; keep those.
      if (message.type !== EVENT_TYPE.MODEL_MESSAGE || isFinishedModelMessage(state, message)) {
        return false;
      }
    } else {
      state.ingestedEventIds.add(message.id);
    }
  }

  if (isFoldNeutralInboundEvent(message)) {
    return false;
  }

  if (message.threadId == null) {
    return false;
  }

  if (message.type === EVENT_TYPE.THREAD_CREATED) {
    state.threadParents.set(message.threadId, {
      parentThreadId: message.parent.threadId,
      toolCallId: message.parent.toolCallId,
    });
    const bucket = state.getOrCreateBucket(message.threadId);
    bucket.title = message.title;
    bucket.agentInfo = message.agentInfo;
    return true;
  }

  if (message.type === EVENT_TYPE.MODEL_MESSAGE && message.threadId === ROOT_THREAD_ID) {
    assertRootThreadEvent(message.threadId, message.type);
  }

  const bucket = state.getOrCreateBucket(message.threadId);
  ingestEventIntoBucket(bucket, message, turnId);

  return isContentAffectingEvent(message);
}

export function ingestTurnEvent(state: PeerThreadFoldState, event: TurnEvent, turnId?: string): void {
  rememberModelMessageTurn(state, event, turnId);
  if (state.ingestedEventIds.has(event.id)) {
    return;
  }
  state.ingestedEventIds.add(event.id);
  if (isFoldNeutralInboundEvent(event)) {
    return;
  }
  if (event.threadId == null) {
    return;
  }

  if (event.type === EVENT_TYPE.THREAD_CREATED) {
    state.threadParents.set(event.threadId, {
      parentThreadId: event.parent.threadId,
      toolCallId: event.parent.toolCallId,
    });
    const bucket = state.getOrCreateBucket(event.threadId);
    bucket.title = event.title;
    bucket.agentInfo = event.agentInfo;
  } else if (event.type === EVENT_TYPE.MODEL_MESSAGE && event.threadId === ROOT_THREAD_ID) {
    assertRootThreadEvent(event.threadId, event.type);
  }

  ingestEventIntoBucket(state.getOrCreateBucket(event.threadId), event, turnId);
}

function resolveAskUserQuestionFromBucket(
  bucket: ThreadBucket,
  ref: Pick<ToolCallRef, 'id' | 'sourceEventId'>,
): { question?: string; options?: string[] } | undefined {
  const modelMessage = bucket.events.get(ref.sourceEventId);
  if (modelMessage?.type !== EVENT_TYPE.MODEL_MESSAGE) {
    return undefined;
  }
  const toolCall = modelMessage.toolCalls?.find(call => call.id === ref.id);
  if (toolCall == null) {
    return undefined;
  }
  return parseAskUserQuestionArgs(toolCall.function.arguments);
}

/** First time this call appeared, so a later replay after approval keeps the original start. */
function toolCallStartedAtById(bucket: ThreadBucket): Map<string, string> {
  const startedAt = new Map<string, string>();
  for (const [, event] of eventsInTimeOrder(bucket)) {
    if (event.type === EVENT_TYPE.MODEL_MESSAGE) {
      for (const toolCall of event.toolCalls ?? []) {
        if (!startedAt.has(toolCall.id)) {
          startedAt.set(toolCall.id, event.createdAt);
        }
      }
      continue;
    }
    if (event.type !== EVENT_TYPE.TOOL_APPROVAL_REQUIRED) {
      continue;
    }
    // Code Mode calls are minted on the approval event, which is the first time they exist.
    for (const toolCall of bucket.harnessToolCalls.get(event.id) ?? []) {
      if (!startedAt.has(toolCall.id)) {
        startedAt.set(toolCall.id, event.createdAt);
      }
    }
  }
  return startedAt;
}

function findToolCallInBucket(bucket: ThreadBucket, toolCallId: string): SdkToolCall | undefined {
  for (const id of bucket.modelMessageIds) {
    const event = bucket.events.get(id);
    if (event?.type !== EVENT_TYPE.MODEL_MESSAGE) {
      continue;
    }
    const match = event.toolCalls?.find(toolCall => toolCall.id === toolCallId);
    if (match != null) {
      return match;
    }
  }
  // A Code Mode script's call is in no model message, so a "remember this" grant can only find
  // its server and tool on the approval event that delivered it.
  for (const toolCalls of bucket.harnessToolCalls.values()) {
    const match = toolCalls.find(toolCall => toolCall.id === toolCallId);
    if (match != null) {
      return match;
    }
  }
  return undefined;
}

export type ToolApprovalPolicyTarget = Pick<ToolApprovalPolicyItem, 'serverName' | 'name'>;

/** In-progress deferred calls carry wrapper metadata; their final delta resolves the target. */
const DEFERRED_CALL_TOOL_NAME = 'call_tool';

function parseDeferredCallToolPolicyTarget(argsText: string): ToolApprovalPolicyTarget | undefined {
  try {
    const parsed: unknown = JSON.parse(argsText);
    if (parsed == null || typeof parsed !== 'object') {
      return undefined;
    }
    const serverName: unknown = Reflect.get(parsed, 'mcp_server');
    const name: unknown = Reflect.get(parsed, 'tool_name');
    return typeof serverName === 'string' && serverName.length > 0 && typeof name === 'string' && name.length > 0
      ? { serverName, name }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Backend policy key is `(serverName, name)`. Direct and resolved deferred calls
 * expose it on `toolInfo`; unresolved deferred wrappers fall back to their arguments.
 */
export function resolveToolApprovalPolicyTarget({
  state,
  threadId,
  toolCallId,
}: {
  state: PeerThreadFoldState;
  threadId: string;
  toolCallId: string;
}): ToolApprovalPolicyTarget | undefined {
  const bucket = state.threads.get(threadId);
  const toolCall = bucket == null ? undefined : findToolCallInBucket(bucket, toolCallId);
  if (toolCall == null) {
    return undefined;
  }
  const toolInfo = toolCall.toolInfo;
  if (toolInfo?.type === TOOL_INFO_TYPE.MCP) {
    const serverName: unknown = Reflect.get(toolInfo, 'serverName');
    const name: unknown = Reflect.get(toolInfo, 'name');
    if (typeof serverName === 'string' && typeof name === 'string') {
      return { serverName, name };
    }
  }
  if (toolCall.function.name === DEFERRED_CALL_TOOL_NAME) {
    return parseDeferredCallToolPolicyTarget(toolCall.function.arguments);
  }
  return undefined;
}

/** Deadline a pending approval stops being answerable; only Code Mode approvals carry one. */
export function resolveToolApprovalExpiry({
  state,
  threadId,
  toolCallId,
}: {
  state: PeerThreadFoldState;
  threadId: string;
  toolCallId: string;
}): string | undefined {
  return state.threads.get(threadId)?.pendingApprovals.get(toolCallId)?.expiresAt;
}

function samePolicyTarget(left: ToolApprovalPolicyTarget, right: ToolApprovalPolicyTarget): boolean {
  return left.serverName === right.serverName && left.name === right.name;
}

/** Pending approval ids whose MCP target matches a session/timed policy. */
export function collectPendingApprovalIdsMatchingPolicy(
  state: PeerThreadFoldState,
  target: ToolApprovalPolicyTarget,
): string[] {
  const ids: string[] = [];
  for (const [threadId, bucket] of state.threads) {
    for (const toolCallId of bucket.pendingApprovals.keys()) {
      const resolved = resolveToolApprovalPolicyTarget({ state, threadId, toolCallId });
      if (resolved != null && samePolicyTarget(resolved, target)) {
        ids.push(toolCallId);
      }
    }
  }
  return ids;
}

/** BE auto-allows matching pending calls; no per-sibling `user.tool_approval` is emitted. */
export function applyApprovalPoliciesToFold(
  state: PeerThreadFoldState,
  policies: readonly ToolApprovalPolicyItem[],
): boolean {
  let applied = false;
  for (const policy of policies) {
    const target = { serverName: policy.serverName, name: policy.name };
    for (const toolCallId of collectPendingApprovalIdsMatchingPolicy(state, target)) {
      recordToolApprovalInFold(state, { toolCallId, approved: true });
      applied = true;
    }
  }
  return applied;
}

function isLinkedCreateSubAgentThread(state: PeerThreadFoldState, subThreadId: string): boolean {
  const link = state.threadParents.get(subThreadId);
  if (link == null) {
    return false;
  }
  const parentBucket = state.threads.get(link.parentThreadId);
  if (parentBucket == null) {
    return false;
  }
  const toolCall = findToolCallInBucket(parentBucket, link.toolCallId);
  return toolCall != null && isCreateSubAgentToolCall(toolCall);
}

function childSubThreadIds(state: PeerThreadFoldState, parentThreadId: string, toolCallId: string): string[] {
  const ids: string[] = [];
  for (const [subThreadId, link] of state.threadParents) {
    if (
      link.parentThreadId === parentThreadId &&
      link.toolCallId === toolCallId &&
      isLinkedCreateSubAgentThread(state, subThreadId)
    ) {
      ids.push(subThreadId);
    }
  }
  return ids;
}

function bucketHasUnresolvedPendingResponses(bucket: ThreadBucket): boolean {
  for (const id of bucket.pendingResponses.keys()) {
    if (!bucket.toolResults.has(id)) {
      return true;
    }
  }
  return false;
}

function bucketAssistantStatus(bucket: ThreadBucket, state: PeerThreadFoldState): MessageStatus {
  if (bucket.pendingApprovals.size > 0) {
    return toolApprovalStatus();
  }
  if (bucketHasUnresolvedPendingResponses(bucket)) {
    return toolResponseStatus();
  }
  // Parent was cancelled: unfinished (or abort-noise) children count as cancelled too.
  if (state.parentTerminalStatus === 'cancelled') {
    if (!bucket.done || (bucket.error != null && isAbortShapedThreadError(bucket.error))) {
      return {
        type: ASSISTANT_MESSAGE_STATUS_TYPE.INCOMPLETE,
        reason: ASSISTANT_MESSAGE_STATUS_REASON.CANCELLED,
      };
    }
  }
  // Real sub-agent failure (not abort noise from a cancel).
  if (bucket.error != null) {
    return {
      type: ASSISTANT_MESSAGE_STATUS_TYPE.INCOMPLETE,
      reason: ASSISTANT_MESSAGE_STATUS_REASON.ERROR,
      error: bucket.error,
    };
  }
  if (!bucket.done) {
    // Parent already failed; child never finished — show parent failure, not "running".
    if (state.parentTerminalStatus === 'error') {
      return {
        type: ASSISTANT_MESSAGE_STATUS_TYPE.INCOMPLETE,
        reason: ASSISTANT_MESSAGE_STATUS_REASON.ERROR,
        error: 'Parent turn failed',
      };
    }
    if (bucket.modelMessageIds.length > 0) {
      return runningAssistantStatus();
    }
  }
  return completeAssistantStatus();
}

function buildSubAgentCustomMetadata(threadId: string, bucket: ThreadBucket): SubAgentMessageCustomMetadata {
  const metadata: SubAgentCustomMetadata = {
    threadId,
    ...(bucket.title != null ? { title: bucket.title } : {}),
    ...(bucket.agentInfo?.name != null ? { name: bucket.agentInfo.name } : {}),
    ...(bucket.agentInfo?.model != null ? { model: bucket.agentInfo.model } : {}),
    ...(bucket.agentInfo?.input != null ? { input: bucket.agentInfo.input } : {}),
  };
  return { [MESSAGE_CUSTOM_KEY.SUB_AGENT]: metadata };
}

function attachSubAgentMessages(
  state: PeerThreadFoldState,
  parentThreadId: string,
  parts: AssistantContentPart[],
): AssistantContentPart[] {
  const parentBucket = state.threads.get(parentThreadId);

  return parts.map(part => {
    if (part.type !== 'tool-call' || parentBucket == null) {
      return part;
    }

    const sdkToolCall = findToolCallInBucket(parentBucket, part.toolCallId);
    if (sdkToolCall == null || !isCreateSubAgentToolCall(sdkToolCall)) {
      return part;
    }

    const childIds = childSubThreadIds(state, parentThreadId, part.toolCallId);
    if (childIds.length === 0) {
      return part;
    }

    const messages: ThreadMessage[] = [];
    const subAgents: SubAgentArtifact['subAgents'] = [];
    for (const childId of childIds) {
      const childMessages = buildSubThreadMessages(state, childId);
      if (childMessages.length > 0) {
        messages.push(...childMessages);
      }
      const childBucket = state.threads.get(childId);
      if (childBucket != null) {
        subAgents.push({
          threadId: childId,
          ...(childBucket.title != null ? { title: childBucket.title } : {}),
          ...(childBucket.agentInfo != null ? { agentInfo: childBucket.agentInfo } : {}),
        });
      }
    }
    if (messages.length === 0 && subAgents.length === 0) {
      return part;
    }

    const artifact: SubAgentArtifact = { subAgents };
    // thread.created (title, agentInfo) arrives before the child's first model.message.
    // Attach artifact-only so UI can render the sub-agent header immediately; see README
    // SubAgentArtifact / MessagePartPrimitive.Messages in agent-ui ToolCallContainer.
    if (messages.length === 0) {
      return { ...part, artifact };
    }
    return { ...part, messages, artifact };
  });
}

function buildThreadAssistantFold(
  state: PeerThreadFoldState,
  threadId: string,
  modelMessageIds?: readonly string[],
): { parts: AssistantContentPart[] } & ToolCallGrouping {
  const bucket = state.threads.get(threadId);
  if (bucket == null) {
    return { parts: [], parallelToolGroups: {}, codeModeParents: {}, reasoningStartedAtMs: [] };
  }

  const scopedModelIds = threadId === ROOT_THREAD_ID && modelMessageIds != null ? new Set(modelMessageIds) : null;
  const modelIdSet = new Set(
    threadId === ROOT_THREAD_ID && modelMessageIds != null ? modelMessageIds : bucket.modelMessageIds,
  );

  const parts: AssistantContentPart[] = [];
  const parallelToolGroups: ParallelToolGroups = {};
  const codeModeParents: CodeModeParents = {};
  const reasoningStartedAtMs: number[] = [];
  const toolCallStartedAt = toolCallStartedAtById(bucket);
  const timingContext = {
    toolResults: bucket.toolResults,
    toolResultCreatedAt: bucket.toolResultCreatedAt,
    toolCallStartedAt,
    pendingApprovals: bucket.pendingApprovals,
    approvalDecisions: bucket.approvalDecisions,
    pendingResponses: bucket.pendingResponses,
  };
  // A single tool call can appear in more than one `model.message` event (e.g.
  // once in the paused turn and again in the resumed turn after a tool
  // approval). assistant-ui keys tool parts by `toolCallId` within a message,
  // so emitting the same id twice crashes the render. Collapse duplicates,
  // letting the latest occurrence win while preserving the original position.
  const toolCallIndexById = new Map<string, number>();
  const pushPart = (part: AssistantContentPart, groupId: string): void => {
    if (part.type === 'tool-call') {
      const existingIndex = toolCallIndexById.get(part.toolCallId);
      if (existingIndex != null) {
        parts[existingIndex] = part;
        return;
      }
      toolCallIndexById.set(part.toolCallId, parts.length);
      // Only the first occurrence is recorded: when a call is replayed in a later model message, it stays in
      // the group of the response that originally requested it.
      parallelToolGroups[part.toolCallId] = groupId;
    }
    parts.push(part);
  };
  // A call a Code Mode script made is not part of any model response, so it stays out of the parallel groups and
  // sits right after the exec that ran it (behind that exec's earlier calls), which lets the UI nest it there.
  const insertCodeModeCall = (part: AssistantContentPart, parentToolCallId: string): boolean => {
    if (part.type !== 'tool-call') {
      return false;
    }
    const existingIndex = toolCallIndexById.get(part.toolCallId);
    if (existingIndex != null) {
      parts[existingIndex] = part;
      return true;
    }
    const parentIndex = toolCallIndexById.get(parentToolCallId);
    if (parentIndex == null) {
      return false;
    }
    let insertAt = parentIndex + 1;
    const isSiblingCall = (candidate: AssistantContentPart | undefined): boolean =>
      candidate?.type === 'tool-call' && codeModeParents[candidate.toolCallId] === parentToolCallId;
    while (isSiblingCall(parts[insertAt])) {
      insertAt += 1;
    }
    parts.splice(insertAt, 0, part);
    for (const [toolCallId, index] of toolCallIndexById) {
      if (index >= insertAt) {
        toolCallIndexById.set(toolCallId, index + 1);
      }
    }
    toolCallIndexById.set(part.toolCallId, insertAt);
    codeModeParents[part.toolCallId] = parentToolCallId;
    return true;
  };
  // Walk insertion order so compaction / model-switch steps sit before the model
  // message they prepare for (PreLLM). Scoped builds still filter via pairing.
  for (const [id, event] of eventsInTimeOrder(bucket)) {
    if (event.type === 'thread.context_compaction_started') {
      if (
        !shouldIncludeCompactionStarted({
          bucket,
          startedId: id,
          scopedModelIds,
          settledTurnCompletedAtMs: state.settledTurnCompletedAtMs,
          parentTerminalStatus: state.parentTerminalStatus,
        })
      ) {
        continue;
      }
      parts.push(compactionPartFromStarted({ bucket, state, started: event }));
      continue;
    }

    if (event.type === EVENT_TYPE.THREAD_SWITCH_MODEL) {
      if (
        isInModelMessageScope({
          bucket,
          eventId: id,
          scopedModelIds,
          settledTurnCompletedAtMs: state.settledTurnCompletedAtMs,
        })
      ) {
        parts.push({ type: 'data', name: EVENT_TYPE.THREAD_SWITCH_MODEL, data: event });
      }
      continue;
    }

    // Calls a Code Mode script made: they arrive on the approval event rather than in a model
    // message, and render in the exec's own group so they sit with the sandbox call that ran them.
    const mintedToolCalls = bucket.harnessToolCalls.get(id);
    if (mintedToolCalls != null && event.type === EVENT_TYPE.TOOL_APPROVAL_REQUIRED) {
      if (
        !isInModelMessageScope({
          bucket,
          eventId: id,
          scopedModelIds,
          settledTurnCompletedAtMs: state.settledTurnCompletedAtMs,
        })
      ) {
        continue;
      }
      for (const toolCall of mintedToolCalls) {
        const part = buildHarnessToolCallPart(toolCall, timingContext);
        const nested = event.sandboxSourceToolCallId != null && insertCodeModeCall(part, event.sandboxSourceToolCallId);
        if (!nested) {
          pushPart(part, id);
        }
      }
      continue;
    }

    if (event.type !== 'model.message' || !modelIdSet.has(id)) {
      continue;
    }

    const startedAtMs = Date.parse(event.createdAt);
    for (const part of buildAssistantContent(event, timingContext)) {
      if (part.type === 'reasoning' && Number.isFinite(startedAtMs)) {
        reasoningStartedAtMs.push(startedAtMs);
      }
      pushPart(part, id);
    }
  }

  return {
    parts: attachSubAgentMessages(state, threadId, parts),
    parallelToolGroups,
    codeModeParents,
    reasoningStartedAtMs,
  };
}

function buildSubThreadMessages(state: PeerThreadFoldState, threadId: string): ThreadMessage[] {
  const bucket = state.threads.get(threadId);
  if (bucket == null) {
    return [];
  }

  const { parts: content, ...grouping } = buildThreadAssistantFold(state, threadId);
  if (content.length === 0) {
    return [];
  }

  const custom = {
    ...buildSubAgentCustomMetadata(threadId, bucket),
    // Sub-agent threads render their own message, so they carry their own groups for parallel calls inside them.
    ...toolCallGroupingCustom(grouping),
    ...(grouping.reasoningStartedAtMs.length > 0
      ? { [MESSAGE_CUSTOM_KEY.AGENT_STEP_REASONING_TIMES]: grouping.reasoningStartedAtMs }
      : {}),
    ...(bucket.pendingApprovals.size > 0 ? toolApprovalMessageCustom(threadId) : {}),
    ...(bucketHasUnresolvedPendingResponses(bucket) ? toolResponseMessageCustom(threadId) : {}),
  };

  return [
    {
      id: `${threadId}-assistant`,
      role: 'assistant',
      content,
      status: bucketAssistantStatus(bucket, state),
      createdAt: new Date(),
      metadata: {
        unstable_state: null,
        unstable_annotations: [],
        unstable_data: [],
        steps: [],
        custom,
      },
    },
  ];
}

export function buildRootAssistantContent(state: PeerThreadFoldState): AssistantContentPart[] {
  return buildThreadAssistantFold(state, ROOT_THREAD_ID).parts;
}

export function buildRootAssistantContentForIds(
  state: PeerThreadFoldState,
  modelMessageIds: readonly string[],
): AssistantContentPart[] {
  return buildThreadAssistantFold(state, ROOT_THREAD_ID, modelMessageIds).parts;
}

/** When callers need parallel tool grouping alongside the content, use this instead of `buildRootAssistantContentForIds`, so both come from the same fold. */
export function buildRootAssistantFoldForIds(
  state: PeerThreadFoldState,
  modelMessageIds: readonly string[],
): { parts: AssistantContentPart[] } & ToolCallGrouping {
  return buildThreadAssistantFold(state, ROOT_THREAD_ID, modelMessageIds);
}

function dropPendingPrompts({
  state,
  shouldDrop,
  stillAwaited = new Set<string>(),
}: {
  state: PeerThreadFoldState;
  shouldDrop: (promptTurnId: string | undefined) => boolean;
  stillAwaited?: ReadonlySet<string>;
}): void {
  for (const bucket of state.threads.values()) {
    for (const prompts of [bucket.pendingApprovals, bucket.pendingResponses]) {
      for (const [toolCallId, prompt] of prompts) {
        if (!stillAwaited.has(toolCallId) && shouldDrop(prompt.turnId)) {
          prompts.delete(toolCallId);
        }
      }
    }
  }
}

/**
 * Drops the approvals and questions a finished turn can no longer answer.
 *
 * Pending prompts live in the session-wide fold. A turn cancelled while it waits on an ask-user
 * question, a tool approval or a Code Mode card never receives its outcome, and a leftover entry
 * would mark every later turn as needing input and report it as paused. Only this turn's prompts
 * go, so a superseded stream finishing late cannot clear a newer turn's. A `done` turn that ends
 * awaiting input names those calls in `requiredActions`, so they stay.
 */
export function dropPromptsOfEndedTurn({
  state,
  turnId,
  turnState,
}: {
  state: PeerThreadFoldState;
  turnId: string | undefined;
  turnState: TerminalTurnState;
}): void {
  const stillAwaited = new Set<string>();
  const requiredActions = turnState.status === TURN_STATUS.DONE ? (turnState.requiredActions ?? []) : [];
  for (const action of requiredActions) {
    if (action.type === EVENT_TYPE.TOOL_APPROVAL_REQUIRED || action.type === EVENT_TYPE.TOOL_RESPONSE_REQUIRED) {
      for (const toolCall of action.toolCalls) {
        stillAwaited.add(toolCall.id);
      }
    }
  }
  dropPendingPrompts({
    state,
    stillAwaited,
    shouldDrop: promptTurnId => turnId === undefined || promptTurnId === undefined || promptTurnId === turnId,
  });
  if (turnId !== undefined) {
    state.turnLifecycles.delete(turnId);
  }
}

/**
 * Drops the prompts and lifecycle state of every turn before `turnId`.
 *
 * A new turn only starts once the previous one is over, but a client that aborts its stream on
 * send may never see that turn's `turn.done`. Its unanswered prompts would otherwise report the
 * new turn as paused.
 */
export function dropPromptsOfPriorTurns({ state, turnId }: { state: PeerThreadFoldState; turnId: string }): void {
  dropPendingPrompts({ state, shouldDrop: promptTurnId => promptTurnId !== turnId });
  for (const lifecycleTurnId of state.turnLifecycles.keys()) {
    if (lifecycleTurnId !== turnId) {
      state.turnLifecycles.delete(lifecycleTurnId);
    }
  }
}

/** Lifecycle tracker for a turn, created on first use. */
export function turnLifecycleFor(state: PeerThreadFoldState, turnId: string): TurnLifecycle {
  let lifecycle = state.turnLifecycles.get(turnId);
  if (lifecycle == null) {
    lifecycle = { authoritative: undefined, inferredPause: false };
    state.turnLifecycles.set(turnId, lifecycle);
  }
  return lifecycle;
}

export function findFirstPendingApprovalThreadId(state: PeerThreadFoldState): string | undefined {
  for (const [threadId, bucket] of state.threads) {
    if (bucket.pendingApprovals.size > 0) {
      return threadId;
    }
  }
  return undefined;
}

export function findFirstPendingResponseThreadId(state: PeerThreadFoldState): string | undefined {
  for (const [threadId, bucket] of state.threads) {
    if (bucketHasUnresolvedPendingResponses(bucket)) {
      return threadId;
    }
  }
  return undefined;
}

export function resolveAskUserQuestion(
  state: PeerThreadFoldState,
  threadId: string,
  ref: Pick<ToolCallRef, 'id' | 'sourceEventId'>,
): { question?: string; options?: string[] } | undefined {
  const bucket = state.threads.get(threadId);
  if (bucket == null) {
    return undefined;
  }
  return resolveAskUserQuestionFromBucket(bucket, ref);
}

export function isRootThreadId(threadId: string | undefined): boolean {
  return threadId === ROOT_THREAD_ID;
}

export function recordToolApprovalInFold(
  fold: PeerThreadFoldState,
  decision: { toolCallId: string; approved: boolean; reason?: string },
): void {
  const record: ApprovalDecisionRef = {
    id: decision.toolCallId,
    approved: decision.approved,
    ...(decision.reason != null ? { reason: decision.reason } : {}),
  };
  let applied = false;
  for (const bucket of fold.threads.values()) {
    if (!bucket.pendingApprovals.has(decision.toolCallId)) {
      continue;
    }
    bucket.pendingApprovals.delete(decision.toolCallId);
    if (!decision.approved && !bucket.toolResultCreatedAt.has(decision.toolCallId)) {
      bucket.toolResultCreatedAt.set(decision.toolCallId, new Date().toISOString());
    }
    bucket.approvalDecisions.set(decision.toolCallId, record);
    applied = true;
  }
  if (applied) {
    return;
  }
  const rootBucket = fold.getOrCreateBucket(ROOT_THREAD_ID);
  if (!decision.approved && !rootBucket.toolResultCreatedAt.has(decision.toolCallId)) {
    rootBucket.toolResultCreatedAt.set(decision.toolCallId, new Date().toISOString());
  }
  rootBucket.approvalDecisions.set(decision.toolCallId, record);
}

/** Persist a user.tool_response answer into fold state (clears pending ask-user). */
export function recordToolResponseInFold(
  fold: PeerThreadFoldState,
  response: { toolCallId: string; content: string },
): void {
  let applied = false;
  for (const bucket of fold.threads.values()) {
    if (!bucket.pendingResponses.has(response.toolCallId)) {
      continue;
    }
    bucket.toolResults.set(response.toolCallId, response.content);
    // The answer is applied before the persisted event arrives, so record the local time until that event replaces it.
    bucket.toolResultCreatedAt.set(response.toolCallId, new Date().toISOString());
    bucket.pendingResponses.delete(response.toolCallId);
    applied = true;
  }
  if (applied) {
    return;
  }
  const rootBucket = fold.getOrCreateBucket(ROOT_THREAD_ID);
  rootBucket.toolResults.set(response.toolCallId, response.content);
  rootBucket.toolResultCreatedAt.set(response.toolCallId, new Date().toISOString());
  rootBucket.pendingResponses.delete(response.toolCallId);
}
