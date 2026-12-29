import {
  SessionLastTurnDetailsSchema,
  type LegacyTurnInputItem,
  type SessionMetrics,
} from '@truefoundry/trueforge-core/agent-session';
import {
  MAIN_THREAD_ID,
  type TurnRecord,
  type TurnSnapshot,
} from '@truefoundry/trueforge-core/agent-session/models/TurnRecord';
import {
  isNonTerminalTurnState,
  type TerminalTurnState,
  type TurnState,
} from '@truefoundry/trueforge-core/agent-session/schemas/turn';
import { assertCreateTurnThreadDelta } from '@truefoundry/trueforge-core/agent-session/store/assertCreateTurnThreadDelta';
import type {
  ClaimTurnExecutorInput,
  FreezeAndGetTurnInput,
  TurnRecordWithoutSnapshot,
  UpdateTurnNonTerminalStateInput,
  UpdateTurnTerminalStateInput,
} from '@truefoundry/trueforge-core/agent-session/store/ISessionStore';
import {
  PreviousTurnRunningError,
  SessionNotFoundError,
  SessionStoreConflictError,
  SessionStoreInvariantError,
  SessionStoreNotFoundError,
  TurnAlreadyExistsError,
  TurnNotFoundError,
  TurnNotRunningError,
  TurnOwnershipLostError,
} from '@truefoundry/trueforge-core/agent-session/store/SessionStoreErrors';
import {
  cancelledStateWithCheckpointMetrics,
  createInitialTurnMetricsCheckpoint,
  foldTurnMetricsCheckpoint,
  resolveStoredTurnMetricsCheckpoint,
} from '@truefoundry/trueforge-core/agent-session/turnMetrics';
import type { CapabilityState, JsonValue } from '@truefoundry/trueforge-core/core/capabilities/AgentCapability';
import type { AgentInfo, AgentParent, MCPServerInitInfo } from '@truefoundry/trueforge-core/core/events/schema';
import type {
  AgentThreadSnapshot,
  ContextMessage,
  ModelSnapshot,
  SubAgentCompletion,
} from '@truefoundry/trueforge-core/core/runtime/AgentThread.types';
import type { CurrentContextUsage } from '@truefoundry/trueforge-core/core/runtime/contextUsage';
import { getEmptyCurrentContextUsage } from '@truefoundry/trueforge-core/core/runtime/contextUsage';
import { UserInputPolicySchema, type UserInputPolicy } from '@truefoundry/trueforge-core/core/runtime/UserInputPolicy';
import type { SandboxInfo } from '@truefoundry/trueforge-core/core/sandbox/Sandbox';
import { sql, type Kysely, type RawBuilder, type Transaction } from 'kysely';
import { isUniqueViolation } from '../../client';
import { jsonbBind, jsonbSetTurnMetrics, jsonText, nowIso } from '../../sqlExpressions';
import type { Database, TurnCheckpoint, TurnThreadCheckpoint } from '../../types';
import { sortedByAppendId } from '../sqlExpressions';

type TurnCustom = Record<string, never>;

function isEmptyCustomRecord(value: Record<string, unknown>): value is TurnCustom {
  return Object.keys(value).length === 0;
}

function parseTurnCustom(value: Record<string, unknown> | null): TurnCustom | null {
  if (value === null) {
    return null;
  }
  if (!isEmptyCustomRecord(value)) {
    throw new SessionStoreInvariantError('non-empty turn custom is not supported');
  }
  return value;
}

/** New thread metadata; mutable per-turn data arrives through dedicated fields. */
export interface NewThreadRegistration {
  thread_id: string;
  parent: AgentParent | null;
  agent_info: AgentInfo | null;
}

export interface TurnKeys {
  session_id: string;
  turn_id: string;
  active_executor_id: string;
}

interface TurnStateAndExecutor {
  state: TurnState;
  active_executor_id: string;
}

function throwIfExecutorMismatch(keys: TurnKeys, activeExecutorId: string): void {
  if (activeExecutorId !== keys.active_executor_id) {
    throw new TurnOwnershipLostError({
      turn_id: keys.turn_id,
      active_executor_id: keys.active_executor_id,
    });
  }
}

export interface NewContextAppend {
  thread_id: string;
  context: ContextMessage[];
  current_context_usage: CurrentContextUsage | null;
  completion: SubAgentCompletion | null;
}

export interface CreateTurnTurnFields {
  turn_id: string;
  first_turn_id: string;
  previous_turn_id: string | null;
  ancestor_ids: string[];
  active_executor_id: string;
  input: LegacyTurnInputItem[];
  state: TurnState;
  custom: Record<string, unknown> | null;
  user_input_policy: UserInputPolicy | null;
}

export interface CreateTurnInput {
  session_id: string;
  turn: CreateTurnTurnFields;
  new_threads: NewThreadRegistration[];
  new_context_appends: NewContextAppend[];
  capability_states: {
    thread_id: string;
    capability_state: CapabilityState | null;
  }[];
  last_activity_timestamp_ms: number;
  update_session_title_if_not_exist: string | null;
  main_thread_model: ModelSnapshot | null;
  mcp_servers: Record<string, MCPServerInitInfo> | null;
  sandbox_info: SandboxInfo | null;
}

export interface GetTurnInput {
  session_id: string;
  turn_id: string;
}

export interface ListTurnsInput {
  session_id: string;
  limit: number;
  offset: number;
}

export interface ListTurnsResult {
  turns: TurnRecordWithoutSnapshot<TurnCustom>[];
  next_offset: number | null;
}

type DbOrTrx = Kysely<Database> | Transaction<Database>;

function lastTurnDetails(input: { turn_id: string; turn_state: TurnState }): RawBuilder<string> {
  return jsonbBind(SessionLastTurnDetailsSchema.parse({ id: input.turn_id, state: input.turn_state }));
}

/**
 * Folds the closed interval and cost delta. last_turn_details moves only for the session's last turn.
 * Pause and a finished turn bump `updated_at`.
 */
async function applyTurnStateToSession(
  db: Transaction<Database>,
  input: {
    id: string;
    turn_id: string;
    turn_state: TurnState;
    duration_ms: number;
    cost_delta: number | undefined;
  },
): Promise<void> {
  let metrics: RawBuilder<SessionMetrics> | undefined;
  if (input.duration_ms > 0) {
    metrics = sql<SessionMetrics>`jsonb_set(
      metrics,
      '$.total_duration_ms',
      jsonb((metrics->>'total_duration_ms') + ${input.duration_ms})
    )`;
  }
  if (input.cost_delta !== undefined) {
    metrics = sql<SessionMetrics>`jsonb_set(
      ${metrics ?? sql`metrics`},
      '$.total_cost_in_usd',
      jsonb(COALESCE(metrics->>'total_cost_in_usd', 0) + ${input.cost_delta})
    )`;
  }
  await db
    .updateTable('session')
    .set({
      last_turn_details: sql<string>`CASE
        WHEN json_extract(last_turn_details, '$.id') = ${input.turn_id} THEN ${lastTurnDetails(input)}
        ELSE last_turn_details
      END`,
      ...(metrics === undefined ? {} : { metrics }),
      ...(input.turn_state.status !== 'running' ? { updated_at: nowIso() } : {}),
    })
    .where('session_id', '=', input.id)
    .execute();
}

function terminalTurnState(state: TurnState, turn_id: string): TerminalTurnState {
  switch (state.status) {
    case 'running':
    case 'paused':
      throw new SessionStoreInvariantError(`expected terminal state for turn ${turn_id}, got ${state.status}`);
    case 'done':
    case 'cancelled':
    case 'error':
      return state;
  }
}

async function loadTurnMetricsRow(
  db: Transaction<Database>,
  keys: { session_id: string; turn_id: string },
): Promise<
  | {
      state: TurnState;
      checkpoint: TurnCheckpoint;
      active_executor_id: string;
      created_at: Date;
    }
  | undefined
> {
  const row = await db
    .selectFrom('turn')
    .select([
      jsonText<TurnState>(sql.ref('state')).as('state'),
      jsonText<TurnCheckpoint>(sql.ref('checkpoint')).as('checkpoint'),
      'active_executor_id',
      'created_at',
    ])
    .where('session_id', '=', keys.session_id)
    .where('turn_id', '=', keys.turn_id)
    .executeTakeFirst();
  if (row === undefined) {
    return undefined;
  }
  return {
    state: row.state,
    checkpoint: row.checkpoint,
    active_executor_id: row.active_executor_id,
    created_at: new Date(row.created_at),
  };
}

async function loadTurnStateAndExecutor(
  db: DbOrTrx,
  keys: { session_id: string; turn_id: string },
): Promise<TurnStateAndExecutor | undefined> {
  const row = await db
    .selectFrom('turn')
    .select([jsonText<TurnState>(sql.ref('state')).as('state'), 'active_executor_id'])
    .where('session_id', '=', keys.session_id)
    .where('turn_id', '=', keys.turn_id)
    .executeTakeFirst();
  return row;
}

/** Classify a 0-row fenced write: missing turn, lost owner, or frozen turn. */
export async function classifyTurnFenceWriteFailure(db: DbOrTrx, keys: TurnKeys): Promise<never> {
  const row = await loadTurnStateAndExecutor(db, keys);
  if (!row) {
    throw new TurnNotFoundError(keys.turn_id);
  }
  throwIfExecutorMismatch(keys, row.active_executor_id);
  throw new TurnNotRunningError(keys.turn_id, terminalTurnState(row.state, keys.turn_id));
}

export async function classifyNonTerminalTurnThreadWriteFailure(
  db: DbOrTrx,
  keys: TurnKeys,
  thread_id: string,
): Promise<never> {
  const row = await loadTurnStateAndExecutor(db, keys);
  if (!row) {
    throw new TurnNotFoundError(keys.turn_id);
  }
  throwIfExecutorMismatch(keys, row.active_executor_id);
  if (row.state.status !== 'running' && row.state.status !== 'paused') {
    throw new TurnNotRunningError(keys.turn_id, terminalTurnState(row.state, keys.turn_id));
  }
  throw new SessionStoreInvariantError(`thread ${thread_id} not found in turn ${keys.turn_id}`);
}

function throwUnlessRunning(turnId: string, state: TurnState): void {
  if (state.status !== 'running') {
    throw new TurnNotRunningError(turnId, terminalTurnState(state, turnId));
  }
}

function throwUnlessNonTerminal(turnId: string, state: TurnState): void {
  if (state.status !== 'running' && state.status !== 'paused') {
    throw new TurnNotRunningError(turnId, terminalTurnState(state, turnId));
  }
}

async function loadSharedTurn(
  db: DbOrTrx,
  keys: { session_id: string; turn_id: string },
): Promise<TurnStateAndExecutor> {
  const row = await loadTurnStateAndExecutor(db, keys);
  if (!row) {
    throw new TurnNotFoundError(keys.turn_id);
  }
  return row;
}

export async function assertOwnedRunningTurn(db: DbOrTrx, keys: TurnKeys): Promise<void> {
  const row = await loadSharedTurn(db, keys);
  throwIfExecutorMismatch(keys, row.active_executor_id);
  throwUnlessRunning(keys.turn_id, row.state);
}

export async function assertOwnedNonTerminalTurn(db: DbOrTrx, keys: TurnKeys): Promise<void> {
  const row = await loadSharedTurn(db, keys);
  throwIfExecutorMismatch(keys, row.active_executor_id);
  throwUnlessNonTerminal(keys.turn_id, row.state);
}

export async function assertTurnNonTerminal(db: DbOrTrx, keys: { session_id: string; turn_id: string }): Promise<void> {
  const row = await loadSharedTurn(db, keys);
  throwUnlessNonTerminal(keys.turn_id, row.state);
}

interface CapabilityAggRow {
  thread_id: string;
  capability_state: Record<string, JsonValue> | null;
}

async function assembleTurnRecord(
  db: DbOrTrx,
  args: { session_id: string; turn_id: string },
): Promise<TurnRecord<TurnCustom> | undefined> {
  const turn = await db
    .selectFrom('turn')
    .select([
      'session_id',
      'turn_id',
      'first_turn_id',
      'previous_turn_id',
      'active_executor_id',
      jsonText<string[]>(sql.ref('ancestor_ids')).as('ancestor_ids'),
      jsonText<LegacyTurnInputItem[]>(sql.ref('input')).as('input'),
      jsonText<TurnState>(sql.ref('state')).as('state'),
      jsonText<TurnCheckpoint>(sql.ref('checkpoint')).as('checkpoint'),
      jsonText<Record<string, unknown> | null>(sql.ref('custom')).as('custom'),
      jsonText<UserInputPolicy | null>(sql.ref('user_input_policy')).as('user_input_policy'),
      'created_at',
      'updated_at',
    ])
    .where('session_id', '=', args.session_id)
    .where('turn_id', '=', args.turn_id)
    .executeTakeFirst();

  if (!turn) {
    return undefined;
  }

  // LEFT JOIN turn_thread + turn_thread_context ORDER BY pos to assemble context per thread.
  // Empty-context threads emit one row with null pos/append_id from the LEFT JOIN.
  const contextRows = await db
    .selectFrom('turn_thread as tt')
    .leftJoin('turn_thread_context as ttc', join =>
      join
        .on('ttc.session_id', '=', args.session_id)
        .on('ttc.turn_id', '=', args.turn_id)
        .onRef('ttc.thread_id', '=', 'tt.thread_id'),
    )
    .leftJoin('thread_context_log as l', join =>
      join
        .on('l.session_id', '=', args.session_id)
        .onRef('l.thread_id', '=', 'tt.thread_id')
        .onRef('l.append_id', '=', 'ttc.append_id'),
    )
    .select([
      'tt.thread_id',
      jsonText<TurnThreadCheckpoint>(sql.ref('tt.checkpoint')).as('checkpoint'),
      jsonText<AgentInfo | null>(sql.ref('tt.agent_info')).as('agent_info'),
      jsonText<CurrentContextUsage>(sql.ref('tt.current_context_usage')).as('current_context_usage'),
      jsonText<ContextMessage | null>(sql.ref('l.body')).as('body'),
      'ttc.pos',
    ])
    .where('tt.session_id', '=', args.session_id)
    .where('tt.turn_id', '=', args.turn_id)
    .orderBy('tt.thread_id')
    .orderBy('ttc.pos')
    .execute();

  const capabilityRows: CapabilityAggRow[] = await db
    .selectFrom('thread_capability_state')
    .select([
      'thread_id',
      sql<Record<string, JsonValue> | null>`json(jsonb_group_object(key, json(state)))`.as('capability_state'),
    ])
    .where('session_id', '=', args.session_id)
    .where('turn_id', '=', args.turn_id)
    .groupBy('thread_id')
    .execute();

  const capabilityByThread = new Map<string, Record<string, JsonValue>>();
  for (const row of capabilityRows) {
    if (row.capability_state !== null) {
      capabilityByThread.set(row.thread_id, row.capability_state);
    }
  }

  const threads: Record<string, AgentThreadSnapshot> = {};
  const orderedBodies = new Map<string, ContextMessage[]>();
  const threadMeta = new Map<
    string,
    {
      checkpoint: TurnThreadCheckpoint;
      agent_info: AgentInfo | null;
      current_context_usage: CurrentContextUsage;
    }
  >();

  for (const row of contextRows) {
    if (!threadMeta.has(row.thread_id)) {
      threadMeta.set(row.thread_id, {
        checkpoint: row.checkpoint,
        agent_info: row.agent_info,
        current_context_usage: row.current_context_usage,
      });
      orderedBodies.set(row.thread_id, []);
    }
    if (row.body !== null) {
      const bodies = orderedBodies.get(row.thread_id);
      if (bodies !== undefined) {
        bodies.push(row.body);
      }
    }
  }

  for (const [threadId, meta] of threadMeta) {
    const context = orderedBodies.get(threadId) ?? [];
    const capability_state = capabilityByThread.get(threadId) ?? null;

    const snap: AgentThreadSnapshot = {
      thread_id: threadId,
      context,
      current_context_usage: meta.current_context_usage,
      parent: meta.checkpoint.parent,
      agent_info: meta.agent_info,
      model: meta.checkpoint.model,
      completion: meta.checkpoint.completion,
      pending_mcp_auth: meta.checkpoint.pending_mcp_auth,
      capability_state,
    };
    threads[threadId] = snap;
  }

  const checkpoint = turn.checkpoint;
  const snapshot: TurnSnapshot = {
    threads,
    mcp_servers: checkpoint.mcp_servers,
    sandbox_info: checkpoint.sandbox_info,
    ...resolveStoredTurnMetricsCheckpoint({
      checkpoint,
      state: turn.state,
      created_at: new Date(turn.created_at),
    }),
  };

  return {
    turn_id: turn.turn_id,
    session_id: turn.session_id,
    first_turn_id: turn.first_turn_id,
    ancestor_ids: turn.ancestor_ids,
    previous_turn_id: turn.previous_turn_id,
    active_executor_id: turn.active_executor_id,
    state: turn.state,
    input: turn.input,
    snapshot,
    created_at: new Date(turn.created_at),
    updated_at: new Date(turn.updated_at),
    custom: parseTurnCustom(turn.custom),
    user_input_policy: UserInputPolicySchema.nullable().parse(turn.user_input_policy),
  };
}

/**
 * createTurn — IMMEDIATE tx (BEGIN IMMEDIATE covers write locking; no FOR UPDATE/FOR SHARE).
 * Context order lives in turn_thread_context (pos, append_id); no context_ids array.
 */
export async function createTurn(db: Kysely<Database>, input: CreateTurnInput): Promise<void> {
  try {
    await db.transaction().execute(async trx => {
      // Step 1: read session tip; no FOR UPDATE (BEGIN IMMEDIATE is the lock).
      const locked = await trx
        .selectFrom('session')
        .select(['session_id'])
        .where('session_id', '=', input.session_id)
        .executeTakeFirst();

      if (!locked) {
        throw new SessionNotFoundError(input.session_id);
      }

      // Step 2: bump session tip + optional title coalesce.
      let sessionUpdate = trx
        .updateTable('session')
        .set({
          last_turn_details: lastTurnDetails({ turn_id: input.turn.turn_id, turn_state: input.turn.state }),
          updated_at: nowIso(),
          last_activity_timestamp_ms: input.last_activity_timestamp_ms,
          // total_turns rides the same tip UPDATE so a later failure in this tx rolls it back.
          metrics: sql`jsonb_set(metrics, '$.total_turns', jsonb((metrics->>'total_turns') + 1))`,
        })
        .where('session_id', '=', input.session_id);

      if (input.update_session_title_if_not_exist !== null) {
        const titleValue = input.update_session_title_if_not_exist;
        sessionUpdate = sessionUpdate.set({
          title: sql<string>`COALESCE(title, ${titleValue})`,
        });
      }

      await sessionUpdate.execute();

      const prevTurnId = input.turn.previous_turn_id;

      let prevCheckpoint: TurnCheckpoint | null = null;
      const prevThreadRows: {
        thread_id: string;
        checkpoint: TurnThreadCheckpoint;
        agent_info: AgentInfo | null;
        current_context_usage: CurrentContextUsage;
        context_pos_max: number;
      }[] = [];

      if (prevTurnId != null) {
        // Read previous turn + its turn_thread rows in one join.
        const prevRows = await trx
          .selectFrom('turn as t')
          .leftJoin('turn_thread as tt', join =>
            join.onRef('tt.session_id', '=', 't.session_id').onRef('tt.turn_id', '=', 't.turn_id'),
          )
          .leftJoin(
            db
              .selectFrom('turn_thread_context')
              .select(['thread_id', 'turn_id', sql<number>`MAX(pos)`.as('max_pos')])
              .where('session_id', '=', input.session_id)
              .where('turn_id', '=', prevTurnId)
              .groupBy(['thread_id', 'turn_id'])
              .as('tc_agg'),
            join => join.onRef('tc_agg.thread_id', '=', 'tt.thread_id').onRef('tc_agg.turn_id', '=', 'tt.turn_id'),
          )
          .select([
            jsonText<TurnCheckpoint>(sql.ref('t.checkpoint')).as('turn_checkpoint'),
            jsonText<TurnState>(sql.ref('t.state')).as('turn_state'),
            'tt.thread_id',
            jsonText<TurnThreadCheckpoint | null>(sql.ref('tt.checkpoint')).as('thread_checkpoint'),
            jsonText<AgentInfo | null>(sql.ref('tt.agent_info')).as('agent_info'),
            jsonText<CurrentContextUsage | null>(sql.ref('tt.current_context_usage')).as('current_context_usage'),
            'tc_agg.max_pos',
          ])
          .where('t.session_id', '=', input.session_id)
          .where('t.turn_id', '=', prevTurnId)
          .execute();

        const first = prevRows[0];
        if (first !== undefined) {
          if (isNonTerminalTurnState(first.turn_state)) {
            throw new PreviousTurnRunningError(prevTurnId);
          }
          prevCheckpoint = first.turn_checkpoint;

          for (const row of prevRows) {
            if (row.thread_id === null) {
              continue;
            }
            if (row.thread_checkpoint === null || row.current_context_usage === null) {
              throw new SessionStoreInvariantError(`previous turn_thread row for ${row.thread_id} is incomplete`);
            }
            prevThreadRows.push({
              thread_id: row.thread_id,
              checkpoint: row.thread_checkpoint,
              agent_info: row.agent_info,
              current_context_usage: row.current_context_usage,
              context_pos_max: row.max_pos ?? 0,
            });
          }
        }
      }

      assertCreateTurnThreadDelta({
        previousThreadIds: new Set(prevThreadRows.map(r => r.thread_id)),
        new_threads: input.new_threads,
        new_context_appends: input.new_context_appends,
        capability_states: input.capability_states,
      });

      const now = nowIso();
      const checkpoint: TurnCheckpoint = {
        mcp_servers: input.mcp_servers ?? prevCheckpoint?.mcp_servers ?? null,
        sandbox_info: input.sandbox_info ?? prevCheckpoint?.sandbox_info ?? null,
        ...createInitialTurnMetricsCheckpoint(now),
      };

      const turnCustom = input.turn.custom ?? null;
      const userInputPolicy = input.turn.user_input_policy;

      // Step 3: insert turn row.
      await trx
        .insertInto('turn')
        .values({
          session_id: input.session_id,
          turn_id: input.turn.turn_id,
          first_turn_id: input.turn.first_turn_id,
          previous_turn_id: input.turn.previous_turn_id ?? null,
          ancestor_ids: jsonbBind(input.turn.ancestor_ids),
          active_executor_id: input.turn.active_executor_id,
          input: jsonbBind(input.turn.input),
          state: jsonbBind(input.turn.state),
          checkpoint: jsonbBind(checkpoint),
          custom: turnCustom !== null ? jsonbBind(turnCustom) : null,
          user_input_policy: userInputPolicy !== null ? jsonbBind(userInputPolicy) : null,
          created_at: now,
          updated_at: now,
        })
        .execute();

      // Step 4: insert new context log rows.
      const logRows: {
        session_id: string;
        thread_id: string;
        turn_id: string;
        body: RawBuilder<string>;
        created_at: string;
      }[] = [];

      for (const append of input.new_context_appends) {
        for (const body of append.context) {
          logRows.push({
            session_id: input.session_id,
            thread_id: append.thread_id,
            turn_id: input.turn.turn_id,
            body: jsonbBind(body),
            created_at: now,
          });
        }
      }

      const newIdsByThread = new Map<string, number[]>();
      if (logRows.length > 0) {
        const inserted = await trx
          .insertInto('thread_context_log')
          .values(logRows)
          .returning(['thread_id', 'append_id'])
          .execute();
        for (const row of sortedByAppendId(inserted)) {
          const list = newIdsByThread.get(row.thread_id);
          if (list === undefined) {
            newIdsByThread.set(row.thread_id, [row.append_id]);
          } else {
            list.push(row.append_id);
          }
        }
      }

      const appendUsageByThread = new Map<string, CurrentContextUsage>();
      const appendCompletionByThread = new Map<string, SubAgentCompletion>();
      for (const append of input.new_context_appends) {
        if (append.current_context_usage !== null) {
          appendUsageByThread.set(append.thread_id, append.current_context_usage);
        }
        if (append.completion !== null) {
          appendCompletionByThread.set(append.thread_id, append.completion);
        }
      }

      // Step 5: insert turn_thread rows for carried-forward and new threads.
      const turnThreadRows: {
        session_id: string;
        turn_id: string;
        thread_id: string;
        checkpoint: RawBuilder<string>;
        agent_info: RawBuilder<string> | null;
        current_context_usage: RawBuilder<string>;
        updated_at: string;
      }[] = [];

      const turnThreadContextRows: {
        session_id: string;
        turn_id: string;
        thread_id: string;
        pos: number;
        append_id: number;
      }[] = [];

      const specModel = (threadId: string) => (threadId === MAIN_THREAD_ID ? input.main_thread_model : null);

      for (const parent of prevThreadRows) {
        const usage = appendUsageByThread.get(parent.thread_id) ?? parent.current_context_usage;
        const completion = appendCompletionByThread.get(parent.thread_id);
        const checkpoint: TurnThreadCheckpoint = {
          ...parent.checkpoint,
          ...(completion !== undefined ? { completion } : {}),
          pending_mcp_auth: false,
          model: specModel(parent.thread_id) ?? parent.checkpoint.model,
        };
        turnThreadRows.push({
          session_id: input.session_id,
          turn_id: input.turn.turn_id,
          thread_id: parent.thread_id,
          checkpoint: jsonbBind(checkpoint),
          agent_info: parent.agent_info !== null ? jsonbBind(parent.agent_info) : null,
          current_context_usage: jsonbBind(usage),
          updated_at: now,
        });
      }

      // One SELECT for all parent context mappings (not N+1 per thread).
      if (prevTurnId != null && prevThreadRows.length > 0) {
        const parentContextRows = await trx
          .selectFrom('turn_thread_context')
          .select(['thread_id', 'pos', 'append_id'])
          .where('session_id', '=', input.session_id)
          .where('turn_id', '=', prevTurnId)
          .where(
            'thread_id',
            'in',
            prevThreadRows.map(r => r.thread_id),
          )
          .orderBy('thread_id')
          .orderBy('pos')
          .execute();

        for (const cr of parentContextRows) {
          turnThreadContextRows.push({
            session_id: input.session_id,
            turn_id: input.turn.turn_id,
            thread_id: cr.thread_id,
            pos: cr.pos,
            append_id: cr.append_id,
          });
        }
      }

      for (const parent of prevThreadRows) {
        const newIds = newIdsByThread.get(parent.thread_id) ?? [];
        const basePos = parent.context_pos_max;
        for (let i = 0; i < newIds.length; i++) {
          const appendId = newIds[i];
          if (appendId !== undefined) {
            turnThreadContextRows.push({
              session_id: input.session_id,
              turn_id: input.turn.turn_id,
              thread_id: parent.thread_id,
              pos: basePos + i + 1,
              append_id: appendId,
            });
          }
        }
      }

      // Step 5b: new threads — fresh turn_thread + mapping rows.
      for (const nt of input.new_threads) {
        const newIds = newIdsByThread.get(nt.thread_id) ?? [];
        const usage = appendUsageByThread.get(nt.thread_id) ?? getEmptyCurrentContextUsage();
        const threadCheckpoint: TurnThreadCheckpoint = {
          parent: nt.parent,
          completion: null,
          pending_mcp_auth: false,
          model: specModel(nt.thread_id),
        };
        turnThreadRows.push({
          session_id: input.session_id,
          turn_id: input.turn.turn_id,
          thread_id: nt.thread_id,
          checkpoint: jsonbBind(threadCheckpoint),
          agent_info: nt.agent_info !== null ? jsonbBind(nt.agent_info) : null,
          current_context_usage: jsonbBind(usage),
          updated_at: now,
        });

        for (let i = 0; i < newIds.length; i++) {
          const appendId = newIds[i];
          if (appendId !== undefined) {
            turnThreadContextRows.push({
              session_id: input.session_id,
              turn_id: input.turn.turn_id,
              thread_id: nt.thread_id,
              pos: i + 1,
              append_id: appendId,
            });
          }
        }
      }

      if (turnThreadRows.length > 0) {
        await trx.insertInto('turn_thread').values(turnThreadRows).execute();
      }

      if (turnThreadContextRows.length > 0) {
        await trx.insertInto('turn_thread_context').values(turnThreadContextRows).execute();
      }

      // Step 6: insert capability state rows (thread coverage asserted above).
      const capabilityStateRows: {
        session_id: string;
        turn_id: string;
        thread_id: string;
        key: string;
        state: RawBuilder<string> | null;
        updated_at: string;
      }[] = [];

      for (const capability of input.capability_states) {
        if (capability.capability_state === null) {
          continue;
        }
        for (const [key, state] of Object.entries(capability.capability_state)) {
          capabilityStateRows.push({
            session_id: input.session_id,
            turn_id: input.turn.turn_id,
            thread_id: capability.thread_id,
            key,
            state: state !== null ? jsonbBind(state) : null,
            updated_at: now,
          });
        }
      }

      if (capabilityStateRows.length > 0) {
        await trx.insertInto('thread_capability_state').values(capabilityStateRows).execute();
      }
    });
  } catch (err) {
    if (err instanceof SessionStoreNotFoundError || err instanceof SessionStoreConflictError) {
      throw err;
    }
    if (isUniqueViolation(err)) {
      throw new TurnAlreadyExistsError(input.turn.turn_id, { cause: err });
    }
    throw err;
  }
}

/**
 * freezeAndGetTurn — cancel if still non-terminal (running or paused), then return the assembled record.
 * Terminal turns are returned unchanged (freeze is a plain read).
 */
export async function freezeAndGetTurn(db: Kysely<Database>, input: FreezeAndGetTurnInput): Promise<TurnRecord> {
  return await db.transaction().execute(async trx => {
    const locked = await loadTurnMetricsRow(trx, input);
    if (locked !== undefined && isNonTerminalTurnState(locked.state)) {
      const completed_at = nowIso();
      const folded = foldTurnMetricsCheckpoint({
        stored: resolveStoredTurnMetricsCheckpoint({
          checkpoint: locked.checkpoint,
          state: locked.state,
          created_at: locked.created_at,
        }),
        transition: {
          kind: 'freeze',
          completed_at,
          stored_status: locked.state.status,
        },
      });
      const cancelledState = cancelledStateWithCheckpointMetrics({
        reason: input.reason,
        completed_at,
        metrics: folded.checkpoint.metrics,
      });
      const updated = await trx
        .updateTable('turn')
        .set({
          state: jsonbBind(cancelledState),
          checkpoint: jsonbSetTurnMetrics(sql.ref('checkpoint'), folded.checkpoint),
          updated_at: nowIso(),
        })
        .where('session_id', '=', input.session_id)
        .where('turn_id', '=', input.turn_id)
        .where(sql<boolean>`state->>'status' IN ('running', 'paused')`)
        .executeTakeFirst();

      if (Number(updated.numUpdatedRows) > 0) {
        const turnDoneEvent = { ...input.turn_done_event, state: cancelledState };
        await trx
          .insertInto('session_event')
          .values({
            session_id: input.session_id,
            turn_id: input.turn_id,
            event_id: turnDoneEvent.id,
            event: jsonbBind(turnDoneEvent),
            created_at: turnDoneEvent.created_at,
          })
          .execute();
        // Only the winning cancel folds; a freeze of an already-terminal turn is a read.
        await applyTurnStateToSession(trx, {
          id: input.session_id,
          turn_id: input.turn_id,
          turn_state: cancelledState,
          duration_ms: folded.duration_ms,
          cost_delta: folded.cost_delta,
        });
      }
    }

    const record = await assembleTurnRecord(trx, input);
    if (!record) {
      throw new TurnNotFoundError(input.turn_id);
    }
    return record;
  });
}

/**
 * getTurn — deferred read tx so assembleTurnRecord's SELECTs share one snapshot.
 * ImmediateSqliteDriver maps setAccessMode('read only') → BEGIN (not IMMEDIATE).
 */
export async function getTurn(db: Kysely<Database>, input: GetTurnInput): Promise<TurnRecord<TurnCustom> | undefined> {
  return db
    .transaction()
    .setAccessMode('read only')
    .execute(trx => assembleTurnRecord(trx, input));
}

/**
 * listTurns — ORDER BY created_at, turn_id; LIMIT limit+1 OFFSET offset.
 * Returns turn rows only (no snapshot assembly); use getTurn for full TurnRecord.
 */
export async function listTurns(db: Kysely<Database>, input: ListTurnsInput): Promise<ListTurnsResult> {
  const rows = await db
    .selectFrom('turn')
    .select([
      'session_id',
      'turn_id',
      'first_turn_id',
      'previous_turn_id',
      'active_executor_id',
      jsonText<string[]>(sql.ref('ancestor_ids')).as('ancestor_ids'),
      jsonText<LegacyTurnInputItem[]>(sql.ref('input')).as('input'),
      jsonText<TurnState>(sql.ref('state')).as('state'),
      jsonText<Record<string, unknown> | null>(sql.ref('custom')).as('custom'),
      jsonText<UserInputPolicy | null>(sql.ref('user_input_policy')).as('user_input_policy'),
      'created_at',
      'updated_at',
    ])
    .where('session_id', '=', input.session_id)
    .orderBy('created_at', 'asc')
    .orderBy('turn_id', 'asc')
    .limit(input.limit + 1)
    .offset(input.offset)
    .execute();

  const hasMore = rows.length > input.limit;
  const page = hasMore ? rows.slice(0, input.limit) : rows;

  const turns: TurnRecordWithoutSnapshot<TurnCustom>[] = page.map(row => ({
    turn_id: row.turn_id,
    session_id: row.session_id,
    first_turn_id: row.first_turn_id,
    ancestor_ids: row.ancestor_ids,
    previous_turn_id: row.previous_turn_id,
    active_executor_id: row.active_executor_id,
    state: row.state,
    input: row.input,
    created_at: new Date(row.created_at),
    updated_at: new Date(row.updated_at),
    custom: parseTurnCustom(row.custom),
    user_input_policy: UserInputPolicySchema.nullable().parse(row.user_input_policy),
  }));

  return {
    turns,
    next_offset: hasMore ? input.offset + input.limit : null,
  };
}

/** Atomically transitions running ↔ paused, checkpoints metrics, and appends turn.update. */
export async function updateTurnNonTerminalState(
  db: Kysely<Database>,
  input: UpdateTurnNonTerminalStateInput,
): Promise<void> {
  await db.transaction().execute(async trx => {
    const expectedSourceStatus = input.state.status === 'paused' ? 'running' : 'paused';
    const locked = await loadTurnMetricsRow(trx, input);
    if (locked === undefined) {
      throw new TurnNotFoundError(input.turn_id);
    }
    throwIfExecutorMismatch(input, locked.active_executor_id);
    if (locked.state.status !== expectedSourceStatus) {
      if (isNonTerminalTurnState(locked.state)) {
        throw new SessionStoreInvariantError(
          `expected ${expectedSourceStatus} state for turn ${input.turn_id}, got ${locked.state.status}`,
        );
      }
      throw new TurnNotRunningError(input.turn_id, terminalTurnState(locked.state, input.turn_id));
    }
    if (input.turn_metrics.status !== input.state.status) {
      throw new SessionStoreInvariantError(
        `turn_metrics status ${input.turn_metrics.status} does not match state ${input.state.status} for turn ${input.turn_id}`,
      );
    }
    const folded = foldTurnMetricsCheckpoint({
      stored: resolveStoredTurnMetricsCheckpoint({
        checkpoint: locked.checkpoint,
        state: locked.state,
        created_at: locked.created_at,
      }),
      transition:
        input.turn_metrics.status === 'paused'
          ? {
              kind: 'pause',
              observed_at: input.turn_metrics.observed_at,
              metrics: input.turn_metrics.metrics,
            }
          : { kind: 'resume', observed_at: input.turn_metrics.observed_at },
    });
    const updated = await trx
      .updateTable('turn')
      .set({
        state: jsonbBind(input.state),
        checkpoint: jsonbSetTurnMetrics(sql.ref('checkpoint'), folded.checkpoint),
        updated_at: nowIso(),
      })
      .where('session_id', '=', input.session_id)
      .where('turn_id', '=', input.turn_id)
      .where('active_executor_id', '=', input.active_executor_id)
      .where(sql<boolean>`state->>'status' = ${expectedSourceStatus}`)
      .executeTakeFirst();

    if (Number(updated.numUpdatedRows) === 0) {
      throw new SessionStoreInvariantError(`turn ${input.turn_id} changed before the metrics checkpoint was written`);
    }

    await trx
      .insertInto('session_event')
      .values({
        session_id: input.session_id,
        turn_id: input.turn_id,
        event_id: input.turn_update_event.id,
        event: jsonbBind(input.turn_update_event),
        created_at: input.turn_update_event.created_at,
      })
      .execute();

    await applyTurnStateToSession(trx, {
      id: input.session_id,
      turn_id: input.turn_id,
      turn_state: input.state,
      duration_ms: folded.duration_ms,
      cost_delta: folded.cost_delta,
    });
  });
}

/** Atomically transitions a non-terminal turn to terminal, checkpoints metrics, and appends turn.done. */
export async function updateTurnTerminalState(
  db: Kysely<Database>,
  input: UpdateTurnTerminalStateInput,
): Promise<void> {
  await db.transaction().execute(async trx => {
    const locked = await loadTurnMetricsRow(trx, input);
    if (locked === undefined) {
      throw new TurnNotFoundError(input.turn_id);
    }
    throwIfExecutorMismatch(input, locked.active_executor_id);
    if (!isNonTerminalTurnState(locked.state)) {
      throw new TurnNotRunningError(input.turn_id, terminalTurnState(locked.state, input.turn_id));
    }
    const folded = foldTurnMetricsCheckpoint({
      stored: resolveStoredTurnMetricsCheckpoint({
        checkpoint: locked.checkpoint,
        state: locked.state,
        created_at: locked.created_at,
      }),
      transition: {
        kind: 'terminal',
        completed_at: input.state.completed_at,
        stored_status: locked.state.status,
        runningPhaseMetrics: input.metrics,
      },
    });
    const updated = await trx
      .updateTable('turn')
      .set({
        state: jsonbBind(input.state),
        checkpoint: jsonbSetTurnMetrics(sql.ref('checkpoint'), folded.checkpoint),
        updated_at: nowIso(),
      })
      .where('session_id', '=', input.session_id)
      .where('turn_id', '=', input.turn_id)
      .where('active_executor_id', '=', input.active_executor_id)
      .where(sql<boolean>`state->>'status' IN ('running', 'paused')`)
      .executeTakeFirst();

    if (Number(updated.numUpdatedRows) === 0) {
      throw new SessionStoreInvariantError(`turn ${input.turn_id} changed before the metrics checkpoint was written`);
    }

    await applyTurnStateToSession(trx, {
      id: input.session_id,
      turn_id: input.turn_id,
      turn_state: input.state,
      duration_ms: folded.duration_ms,
      cost_delta: folded.cost_delta,
    });

    await trx
      .insertInto('session_event')
      .values({
        session_id: input.session_id,
        turn_id: input.turn_id,
        event_id: input.turn_done_event.id,
        event: jsonbBind(input.turn_done_event),
        created_at: input.turn_done_event.created_at,
      })
      .execute();
  });
}

/** One conditional update: paused and still owned by `expected_executor_id`. */
export async function claimTurnExecutor(db: Kysely<Database>, input: ClaimTurnExecutorInput): Promise<boolean> {
  const result = await db
    .updateTable('turn')
    .set({
      active_executor_id: input.new_executor_id,
      updated_at: nowIso(),
    })
    .where('session_id', '=', input.session_id)
    .where('turn_id', '=', input.turn_id)
    .where('active_executor_id', '=', input.expected_executor_id)
    .where(sql`state->>'status'`, '=', 'paused')
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}
