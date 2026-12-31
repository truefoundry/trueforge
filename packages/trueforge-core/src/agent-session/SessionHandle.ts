/**
 * Bound session handle: starts turns via {@link SessionHandle.createTurn}.
 */
import { AgentHarnessError } from '../core/errors';
import { newEventId, type TurnUserEvent, type UserMessage } from '../core/events/schema';
import { DEFAULT_EXEC_APPROVAL_MIN_CONFIDENCE, ExecApprovalGate } from '../core/execApproval/ExecApprovalGate';
import { AUTO_MODEL } from '../core/llm/model';
import { routingConversation } from '../core/modelRouting/conversation';
import type { RouteInput } from '../core/modelRouting/router';
import type { AgentDefinition } from '../core/runtime/AgentDefinition';
import { modelSnapshotFromAgent } from '../core/runtime/AgentModel';
import { AgentThread } from '../core/runtime/AgentThread';
import type {
  AgentInfo,
  AgentThreadAppendContext,
  AgentThreadConstructorInput,
  AgentThreadSnapshot,
  ModelSnapshot,
} from '../core/runtime/AgentThread.types';
import { AgentThreadOrchestrator } from '../core/runtime/AgentThreadOrchestrator';
import type { CreateDynamicSubAgentThread } from '../core/runtime/CreateDynamicSubAgentThread';
import type { HarnessSandbox } from '../core/sandbox/Sandbox';
import type { AgentTracing } from '../core/tracing/AgentTracing';
import { builtinsFromSpec } from './builtinsFromSpec';
import {
  type ITurnResourceResolver,
  type ResolvedAgentDefinition,
  type UserInputPolicy,
} from './ITurnResourceResolver';
import type { SessionRecord } from './models/SessionRecord';
import { MAIN_THREAD_ID, type TurnRecord, type TurnSnapshot } from './models/TurnRecord';
import type { AgentSpec } from './schemas/agentSpec';
import type { PersistedTurnEvent, SessionEventItem } from './schemas/events';
import { EventType, type TurnDoneEvent } from './schemas/events';
import type { TokenPagination } from './schemas/pagination';
import type { SessionAgent } from './schemas/session';
import { CancellationReason } from './schemas/turn';
import type { ISessionStore, NewThreadInit, TurnContextAppend, TurnRecordWithoutSnapshot } from './store/ISessionStore';
import { TurnNotFoundError, TurnNotRunningError, TurnOwnershipLostError } from './store/SessionStoreErrors';
import { TurnHandle } from './TurnHandle';
import { createInitialTurnMetricsCheckpoint } from './turnMetrics';

/** How many recent ancestors SessionHandle persists on each turn. Store-local. */
const MAX_TURN_ANCESTORS = 20;

/** A turn's parent: `'auto'`/omitted → session tip; `'none'` → new root; id → that turn. Null means a fresh context. */
export function resolvePreviousTurnId(
  requested: string | undefined,
  lastTurnId: string | null | undefined,
): string | null {
  if (requested === 'none') {
    return null;
  }
  if (requested === undefined || requested === 'auto') {
    return lastTurnId ?? null;
  }
  return requested;
}

function toNewThreadInit(snapshot: AgentThreadSnapshot): NewThreadInit {
  const { context, current_context_usage, completion, capability_state, model, ...rest } = snapshot;
  void context;
  void current_context_usage;
  void completion;
  void capability_state;
  void model;
  return rest;
}

function collectContextAppends(
  events: AsyncGenerator<AgentThreadAppendContext, void, unknown>,
): Promise<TurnContextAppend[]> {
  return (async () => {
    const appendMap = new Map<string, TurnContextAppend>();
    for await (const event of events) {
      const existing = appendMap.get(event.thread_id);
      if (existing) {
        existing.context.push(...event.context);
        if (event.current_context_usage !== null) {
          existing.current_context_usage = event.current_context_usage;
        }
        if (event.completion !== undefined) {
          existing.completion = event.completion;
        }
      } else {
        appendMap.set(event.thread_id, {
          thread_id: event.thread_id,
          context: [...event.context],
          current_context_usage: event.current_context_usage,
          completion: event.completion ?? null,
        });
      }
    }
    return [...appendMap.values()];
  })();
}

function cancelledTurnDoneEvent(reason: CancellationReason): TurnDoneEvent {
  return {
    type: EventType.TURN_DONE,
    id: newEventId(),
    created_at: new Date().toISOString(),
    state: {
      status: 'cancelled',
      reason,
      completed_at: new Date().toISOString(),
    },
    thread_id: null,
  };
}

function threadsRecordFromMap(threads: Map<string, AgentThread>): Record<string, AgentThreadSnapshot> {
  const out: Record<string, AgentThreadSnapshot> = {};
  for (const [id, thread] of threads) {
    out[id] = thread.toSnapshot();
  }
  return out;
}

// Current-turn thread ids. Main (`MAIN_THREAD_ID`) is always present — first turn
// synthesizes it; later turns always carry it in the previous snapshot.
function threadIdsForCurrentTurn(snapshot: TurnSnapshot | undefined): string[] {
  return snapshot ? Object.keys(snapshot.threads) : [MAIN_THREAD_ID];
}

/** The models a thread may be routed to: the spec's own candidates, else the tenant's. */
function routingCandidateModels({
  spec,
  resolver,
}: {
  spec: AgentSpec;
  resolver: Pick<ITurnResourceResolver, 'routingCandidateModels'>;
}): readonly string[] {
  const own = spec.model.type === AUTO_MODEL ? spec.model.candidate_models : [];
  return own.length > 0 ? own : resolver.routingCandidateModels;
}

export class SessionHandle<
  TTransaction = never,
  TSessionCustom extends object = Record<string, never>,
  TTurnCustom extends object = Record<string, never>,
> {
  private readonly store: ISessionStore<TTransaction, TSessionCustom, TTurnCustom>;
  private session: SessionRecord<TSessionCustom>;

  constructor(options: {
    store: ISessionStore<TTransaction, TSessionCustom, TTurnCustom>;
    session: SessionRecord<TSessionCustom>;
  }) {
    this.store = options.store;
    this.session = options.session;
  }

  get session_id(): string {
    return this.session.session_id;
  }

  get tenant_id(): string {
    return this.session.tenant_id;
  }

  get agent(): SessionAgent {
    return this.session.agent;
  }

  get custom(): TSessionCustom | null {
    return this.session.custom;
  }

  get metadata(): SessionRecord<TSessionCustom>['metadata'] {
    return this.session.metadata;
  }

  get record(): SessionRecord<TSessionCustom> {
    return this.session;
  }

  /**
   * Prepares and commits a new turn — NO execution happens here (execution =
   * TurnHandle.stream()). Builds threads from the previous turn's snapshot, then
   * sends the input through the orchestrator fully drained (validation +
   * context append; empty input still preflights threads awaiting user input),
   * then persists via one atomic store.createTurn LAST. A send/validation
   * failure therefore persists nothing. The returned turn is durable with
   * state { status: 'running' }.
   *
   * On any failure, createTurn() closes the resolver (best-effort) before rethrowing,
   * so resources acquired here (e.g. a sandbox VM) never outlive a failed run.
   * On success, ownership of resolver.close() passes to TurnHandle.stream().
   *
   * `previous_turn_id`: omitted/`'auto'` → session tip; `'none'` → new root
   * (no parent, even on a non-empty session); string → fork from that turn
   * (must exist). Concurrent `'auto'` forks both succeed.
   */
  async createTurn(input: {
    turn_id: string;
    active_executor_id: string;
    resolver: ITurnResourceResolver<TTurnCustom>;
    abortController: AbortController;
    /** 'auto'/omitted → session.last_turn_details.id; 'none' → new root; id → fork from that turn. */
    previous_turn_id?: string | undefined;
    input?: UserMessage[] | undefined;
    user_input_policy: UserInputPolicy | undefined;
    /**
     * Forwarded to store.createTurn: sets session.title in the same atomic
     * unit IF the session has none; never overwrites. The caller derives the
     * value (e.g. from the first user message) — the library does not.
     */
    update_session_title_if_not_exist?: string | undefined;
    /** Value = stored as-is. Fn = merge over previous turn's custom. Omitted = undefined. */
    custom?: TTurnCustom | ((previous?: TTurnCustom) => TTurnCustom) | undefined;
  }): Promise<TurnHandle<TTransaction, TTurnCustom>> {
    const previousTurnId = resolvePreviousTurnId(input.previous_turn_id, this.session.last_turn_details?.id);
    const previous = previousTurnId
      ? await this.freezeTurn({
          turn_id: previousTurnId,
          reason: CancellationReason.CancelledForNextTurn,
        })
      : undefined;

    const custom = typeof input.custom === 'function' ? input.custom(previous?.custom ?? undefined) : input.custom;

    // Dispose-on-early-failure: any resource acquired below (sandbox handle,
    // MCP connections) is owned by createTurn() until the TurnHandle is returned; from then
    // on TurnHandle.stream()'s finally owns resolver.close(). On any throw in this
    // acquisition phase we close the resolver (best-effort, error swallowed)
    // and rethrow — same pattern as the gateway's sessionTurnHandler, which
    // wraps getAgent/handler.init and calls gatewayStore.dispose() on failure.
    try {
      const { orchestrator, agentThreads, mainThreadModel } = await this.assembleTurn({
        previous,
        userInputPolicy: input.user_input_policy,
        resuming: false,
        userMessage: input.input,
        resolver: input.resolver,
        abortController: input.abortController,
        pendingTurnEvents: [],
      });

      const new_context_appends = await collectContextAppends(orchestrator.send(input.input ?? []));

      const turnId = input.turn_id;
      const now = new Date();

      const new_threads: NewThreadInit[] = [];
      if (!previous) {
        const root = agentThreads.get(MAIN_THREAD_ID);
        if (root) {
          new_threads.push(toNewThreadInit(root.toSnapshot()));
        }
      } else {
        for (const [threadId, thread] of agentThreads) {
          if (previous.snapshot.threads[threadId] === undefined) {
            new_threads.push(toNewThreadInit(thread.toSnapshot()));
          }
        }
      }

      const turnInit: TurnRecordWithoutSnapshot<TTurnCustom> = {
        turn_id: turnId,
        session_id: this.session.session_id,
        first_turn_id: previous?.first_turn_id ?? turnId,
        ancestor_ids: previous ? [...previous.ancestor_ids, previous.turn_id].slice(-MAX_TURN_ANCESTORS) : [],
        previous_turn_id: previousTurnId,
        active_executor_id: input.active_executor_id,
        state: { status: 'running' },
        input: input.input ?? [],
        created_at: now,
        updated_at: now,
        custom: custom ?? null,
      };

      const turnRecord: TurnRecord<TTurnCustom> = {
        ...turnInit,
        snapshot: {
          threads: threadsRecordFromMap(agentThreads),
          mcp_servers: previous?.snapshot.mcp_servers ?? null,
          sandbox_info: previous?.snapshot.sandbox_info ?? null,
          approval_auto_response: input.user_input_policy?.approval_auto_response ?? null,
          mcp_auth_auto_response: input.user_input_policy?.mcp_auth_auto_response ?? null,
          ask_user_questions: input.user_input_policy?.ask_user_questions ?? null,
          ...createInitialTurnMetricsCheckpoint(now.toISOString()),
        },
      };

      await this.store.createTurn({
        turn: turnInit,
        new_threads,
        new_context_appends,
        capability_states: [...agentThreads].map(([thread_id, thread]) => ({
          thread_id,
          capability_state: thread.toSnapshot().capability_state,
        })),
        update_session_title_if_not_exist: input.update_session_title_if_not_exist ?? null,
        main_thread_model: mainThreadModel,
        user_input_policy: input.user_input_policy,
      });

      const refreshed = await this.store.getSession({
        tenant_id: this.tenant_id,
        session_id: this.session.session_id,
      });
      if (refreshed) {
        this.session = refreshed;
      }

      return new TurnHandle({
        store: this.store,
        turn: turnRecord,
        orchestrator,
        resolver: input.resolver,
        abortController: input.abortController,
      });
    } catch (error) {
      await input.resolver.close().catch((closeError: unknown) => {
        input.resolver.logger.warn('TurnResourceResolver.close() failed after createTurn() error', {
          err: closeError,
          reportable_error: { error: closeError },
        });
      });
      throw error;
    }
  }

  /**
   * Rebuild a paused turn from its own snapshot. Does not create a row, freeze a
   * predecessor, or re-send the original input. The caller must already own
   * `active_executor_id`. Unconsumed inbox rows are placed on the orchestrator
   * before the handle is returned, so a later send() lands after them.
   */
  async rebuildTurn(input: {
    turn_id: string;
    active_executor_id: string;
    resolver: ITurnResourceResolver<TTurnCustom>;
    abortController: AbortController;
  }): Promise<TurnHandle<TTransaction, TTurnCustom>> {
    try {
      const turn = await this.store.getTurn({
        session_id: this.session.session_id,
        turn_id: input.turn_id,
      });
      if (!turn) {
        throw new TurnNotFoundError(input.turn_id);
      }
      if (turn.active_executor_id !== input.active_executor_id) {
        throw new TurnOwnershipLostError({
          turn_id: input.turn_id,
          active_executor_id: input.active_executor_id,
        });
      }
      if (turn.state.status === 'running') {
        throw new Error(`Turn ${input.turn_id} must be paused to rebuild`);
      }
      if (turn.state.status !== 'paused') {
        throw new TurnNotRunningError(input.turn_id, turn.state);
      }

      const pendingTurnEvents = await this.store.listUnconsumedTurnInboundEvents({
        session_id: this.session.session_id,
        turn_id: input.turn_id,
      });
      input.resolver.logger.info('Rebuilding paused turn', {
        pendingEventCount: pendingTurnEvents.length,
      });
      const { orchestrator } = await this.assembleTurn({
        previous: turn,
        userInputPolicy: turn.snapshot,
        resuming: true,
        userMessage: undefined,
        resolver: input.resolver,
        abortController: input.abortController,
        pendingTurnEvents,
      });

      return new TurnHandle({
        store: this.store,
        turn,
        orchestrator,
        resolver: input.resolver,
        abortController: input.abortController,
      });
    } catch (error) {
      await input.resolver.close().catch((closeError: unknown) => {
        input.resolver.logger.warn('TurnResourceResolver.close() failed after rebuildTurn() error', {
          err: closeError,
        });
      });
      throw error;
    }
  }

  /**
   * Conditionally cancel a running or paused turn in this session and return the
   * now-immutable record. Already-terminal turns are returned unchanged.
   * Missing turn → {@link TurnNotFoundError}.
   */
  async freezeTurn(input: { turn_id: string; reason: CancellationReason }): Promise<TurnRecord<TTurnCustom>> {
    // TODO: freeze omits token usage and cost accumulated since the last resume.
    return this.store.freezeAndGetTurn({
      session_id: this.session.session_id,
      turn_id: input.turn_id,
      reason: input.reason,
      turn_done_event: cancelledTurnDoneEvent(input.reason),
    });
  }

  /** The stored turn, including its snapshot. Undefined when this session has no such turn. */
  async getTurn(turn_id: string): Promise<TurnRecord<TTurnCustom> | undefined> {
    return this.store.getTurn({
      session_id: this.session.session_id,
      turn_id,
    });
  }

  /** Paginated events for one turn in this session. */
  async listTurnEvents(input: {
    turn_id: string;
    limit: number;
    page_token?: string | undefined;
    order?: 'asc' | 'desc' | undefined;
  }): Promise<{
    data: PersistedTurnEvent[];
    pagination: TokenPagination;
  }> {
    return this.store.listTurnEvents({
      session_id: this.session.session_id,
      turn_id: input.turn_id,
      limit: input.limit,
      page_token: input.page_token,
      order: input.order,
    });
  }

  /** Paginated list of this session's turn rows (no snapshot). */
  async listTurns(input: {
    limit: number;
    page_token?: string | undefined;
  }): Promise<{ data: TurnRecordWithoutSnapshot<TTurnCustom>[]; pagination: TokenPagination }> {
    return this.store.listTurns({
      session_id: this.session.session_id,
      limit: input.limit,
      page_token: input.page_token,
    });
  }

  /**
   * Paginated session-wide feed of persisted events across turns, including
   * turn.created / turn.done lifecycle events. Reads from the store only —
   * nothing is synthesized on read.
   */
  async listEvents(input: {
    limit: number;
    page_token?: string | undefined;
    last_turn_id?: string | undefined;
  }): Promise<{
    data: SessionEventItem[];
    pagination: TokenPagination;
  }> {
    return this.store.listSessionEvents({
      session_id: this.session.session_id,
      limit: input.limit,
      page_token: input.page_token,
      last_turn_id: input.last_turn_id,
    });
  }

  /**
   * Threads and orchestrator for one turn. `previous` is the frozen predecessor,
   * absent for a new root, or the paused turn itself when rebuilding.
   */
  private async assembleTurn(input: {
    previous: TurnRecord<TTurnCustom> | undefined;
    userInputPolicy: UserInputPolicy | undefined;
    userMessage: UserMessage[] | undefined;
    resuming: boolean;
    resolver: ITurnResourceResolver<TTurnCustom>;
    abortController: AbortController;
    pendingTurnEvents: TurnUserEvent[];
  }): Promise<{
    orchestrator: AgentThreadOrchestrator;
    agentThreads: Map<string, AgentThread>;
    mainThreadModel: ModelSnapshot | null;
  }> {
    const tracing = input.resolver.createTracing();
    const agent = this.session.agent;
    const agentSpec =
      agent.type === 'inline' ? agent.spec : await input.resolver.resolveAgentSpec({ agent_id: agent.id });
    // The spec this turn runs with, which the policy can narrow.
    const spec =
      input.userInputPolicy?.ask_user_questions === false
        ? { ...agentSpec, config: { ...agentSpec.config, ask_user_questions: { enabled: false } } }
        : agentSpec;
    if (spec.model.type === AUTO_MODEL && !input.resolver.autoModelRouterAvailable) {
      throw new AgentHarnessError('auto_model_unavailable', 'Auto mode is turned off for this tenant');
    }
    const sandbox = await input.resolver.resolveSandbox({
      spec,
      existing: input.previous?.snapshot.sandbox_info ?? undefined,
      previousTurn: input.previous,
      signal: input.abortController.signal,
      tracing,
    });

    const definitionsByThreadId = await this.resolveAgentDefinitions({
      previous: input.previous,
      userInputPolicy: input.userInputPolicy,
      resolver: input.resolver,
      spec,
      tracing,
      signal: input.abortController.signal,
    });

    // Wire Code Mode once from main toolSets before threads share the sandbox.
    const mainDefinition = definitionsByThreadId.get(MAIN_THREAD_ID);
    if (!mainDefinition) {
      throw new Error('Unreachable: missing resolved agent definition for main thread');
    }
    if (sandbox) {
      sandbox.configureCodeMode(mainDefinition.definition.toolSets ?? []);
    }

    const { decisionModel } = input.resolver;
    const execApprovalGate =
      decisionModel === undefined
        ? undefined
        : new ExecApprovalGate({
            classifier: decisionModel,
            minConfidence: input.resolver.execApprovalMinConfidence ?? DEFAULT_EXEC_APPROVAL_MIN_CONFIDENCE,
            logger: input.resolver.logger,
          });

    const agentThreads = this.buildThreads({
      previous: input.previous,
      resuming: input.resuming,
      userMessage: input.userMessage,
      resolver: input.resolver,
      spec,
      sandbox,
      execApprovalGate,
      tracing,
      definitionsByThreadId,
    });

    const rootThread = agentThreads.get(MAIN_THREAD_ID);
    if (!rootThread) {
      throw new Error('Unreachable: missing main thread');
    }
    const createDynamicSubAgentThread = this.makeCreateDynamicSubAgentThread({
      resolver: input.resolver,
      userInputPolicy: input.userInputPolicy,
      previous: input.previous,
      resuming: input.resuming,
      userMessage: input.userMessage,
      rootThread,
      spec,
      sandbox,
      execApprovalGate,
      tracing,
    });

    const previousMcpServers = input.previous?.snapshot.mcp_servers;
    const maxParallelSubAgents = input.resolver.maxParallelSubAgents;
    const orchestrator = new AgentThreadOrchestrator({
      agentThreads,
      ...(maxParallelSubAgents !== undefined ? { maxParallelSubAgents } : {}),
      createDynamicSubAgentThread,
      tracing,
      logger: input.resolver.logger,
      pendingTurnEvents: input.pendingTurnEvents,
      mcpServers:
        previousMcpServers !== null && previousMcpServers !== undefined ? Object.values(previousMcpServers) : [],
      codeModeApprovalBroker: sandbox?.codeModeApprovalBroker,
    });

    const mainThreadModel: ModelSnapshot | null =
      spec.model.type === AUTO_MODEL
        ? null
        : { name: spec.model.name, effort: spec.model.params?.reasoning_effort ?? null };
    return { orchestrator, agentThreads, mainThreadModel };
  }

  private async resolveAgentDefinitions(input: {
    previous: TurnRecord<TTurnCustom> | undefined;
    userInputPolicy: UserInputPolicy | undefined;
    resolver: ITurnResourceResolver<TTurnCustom>;
    spec: AgentSpec;
    tracing: AgentTracing;
    signal: AbortSignal;
  }): Promise<Map<string, ResolvedAgentDefinition>> {
    const snapshots = input.previous?.snapshot.threads;
    const threadIds = threadIdsForCurrentTurn(input.previous?.snapshot);
    const definitionsByThreadId = new Map<string, ResolvedAgentDefinition>();
    await Promise.all(
      threadIds.map(async threadId => {
        const resolved = await input.resolver.resolveAgentDefinition({
          spec: input.spec,
          agent_info: snapshots?.[threadId]?.agent_info ?? undefined,
          previousTurn: input.previous,
          userInputPolicy: input.userInputPolicy,
          signal: input.signal,
          tracing: input.tracing,
        });
        definitionsByThreadId.set(threadId, resolved);
      }),
    );
    return definitionsByThreadId;
  }

  private buildThreads(input: {
    previous: TurnRecord<TTurnCustom> | undefined;
    resuming: boolean;
    userMessage: UserMessage[] | undefined;
    resolver: ITurnResourceResolver<TTurnCustom>;
    spec: AgentSpec;
    sandbox: HarnessSandbox | undefined;
    execApprovalGate: ExecApprovalGate | undefined;
    tracing: AgentTracing;
    definitionsByThreadId: ReadonlyMap<string, ResolvedAgentDefinition>;
  }): Map<string, AgentThread> {
    const snapshots = input.previous?.snapshot.threads;
    const map = new Map<string, AgentThread>();
    for (const threadId of threadIdsForCurrentTurn(input.previous?.snapshot)) {
      const resolvedDefinition = input.definitionsByThreadId.get(threadId);
      if (!resolvedDefinition) {
        throw new Error(`Unreachable: missing resolved agent definition for thread '${threadId}'`);
      }
      map.set(
        threadId,
        this.buildThread({
          threadId,
          previous: input.previous,
          resuming: input.resuming,
          userMessage: input.userMessage,
          previousThreadSnapshot: snapshots?.[threadId],
          resolver: input.resolver,
          spec: input.spec,
          sandbox: input.sandbox,
          execApprovalGate: input.execApprovalGate,
          tracing: input.tracing,
          resolvedDefinition,
        }),
      );
    }
    return map;
  }

  private buildThread(input: {
    threadId: string;
    previous: TurnRecord<TTurnCustom> | undefined;
    resuming: boolean;
    userMessage: UserMessage[] | undefined;
    previousThreadSnapshot?: AgentThreadSnapshot | undefined;
    resolver: ITurnResourceResolver<TTurnCustom>;
    spec: AgentSpec;
    sandbox: HarnessSandbox | undefined;
    execApprovalGate: ExecApprovalGate | undefined;
    tracing: AgentTracing;
    resolvedDefinition: ResolvedAgentDefinition;
  }): AgentThread {
    const { definition, extraCapabilities } = input.resolvedDefinition;
    const isChild = Boolean(input.previousThreadSnapshot?.parent);
    const lastUsedModel = input.previousThreadSnapshot?.model ?? null;
    const capabilities = [
      ...builtinsFromSpec({
        spec: input.spec,
        isChild,
        sandbox: input.sandbox,
        tracing: input.tracing,
        webSearchProvider: input.resolver.webSearchProvider,
        artifactsProvider: input.resolver.artifactsProvider,
        channelAdapter: input.resolver.channelAdapter,
        logger: input.resolver.logger,
      }),
      ...(extraCapabilities ?? []),
    ];
    return new AgentThread({
      definition,
      resolveModel: this.threadModelResolver({
        resolver: input.resolver,
        spec: input.spec,
        previous: input.previous,
        resuming: input.resuming,
        userMessage: input.userMessage,
        threadId: input.threadId,
        // Only the main thread has no parent.
        isRoot: !isChild,
        subagentRequest: input.previousThreadSnapshot?.agent_info ?? undefined,
        rootModel: input.previous?.snapshot.threads[MAIN_THREAD_ID]?.model ?? undefined,
      }),
      threadId: input.threadId,
      title: input.previousThreadSnapshot?.agent_info?.name ?? (isChild ? input.threadId : 'main'),
      sandbox: input.sandbox,
      execApprovalGate: input.execApprovalGate,
      context: input.previousThreadSnapshot?.context,
      currentContextUsage: input.previousThreadSnapshot?.current_context_usage,
      parent: input.previousThreadSnapshot?.parent ?? undefined,
      agentInfo: input.previousThreadSnapshot?.agent_info ?? undefined,
      preComputedCompletion: input.previousThreadSnapshot?.completion ?? undefined,
      pendingMCPAuth: input.previousThreadSnapshot?.pending_mcp_auth,
      capabilities,
      capabilityState: input.previousThreadSnapshot?.capability_state ?? undefined,
      lastUsedModel,
      resolveLastUsedModel: this.lastUsedModelResolver({ resolver: input.resolver, spec: input.spec, lastUsedModel }),
      tracing: input.tracing,
      logger: input.resolver.logger,
    });
  }

  private makeCreateDynamicSubAgentThread(input: {
    resolver: ITurnResourceResolver<TTurnCustom>;
    userInputPolicy: UserInputPolicy | undefined;
    previous: TurnRecord<TTurnCustom> | undefined;
    resuming: boolean;
    userMessage: UserMessage[] | undefined;
    rootThread: AgentThread;
    spec: AgentSpec;
    sandbox: HarnessSandbox | undefined;
    execApprovalGate: ExecApprovalGate | undefined;
    tracing: AgentTracing;
  }): CreateDynamicSubAgentThread {
    return async params => {
      const { definition, extraCapabilities } = await input.resolver.resolveAgentDefinition({
        spec: input.spec,
        agent_info: params.request,
        previousTurn: input.previous,
        userInputPolicy: input.userInputPolicy,
        signal: params.signal,
        tracing: input.tracing,
      });
      const childDefinition: AgentDefinition = {
        ...definition,
        toolSets: params.parentDefinition.toolSets ?? definition.toolSets,
        // The delegated task goes in as the initial user message; the sub-agent
        // system prompt is SUB_AGENT_IDENTITY (added by AgentThread.buildInstruction).
        instruction: undefined,
        messages: [{ role: 'user', content: params.request.input }],
        // Sub-agents should return free-form summaries to the parent, not the user-facing structured response.
        responseFormat: undefined,
      };
      const capabilities = [
        ...builtinsFromSpec({
          spec: input.spec,
          isChild: true,
          sandbox: input.sandbox,
          tracing: input.tracing,
          webSearchProvider: input.resolver.webSearchProvider,
          artifactsProvider: input.resolver.artifactsProvider,
          channelAdapter: input.resolver.channelAdapter,
          logger: input.resolver.logger,
        }),
        ...(extraCapabilities ?? []),
      ];
      const rootModel = input.rootThread.model;
      return new AgentThread({
        definition: childDefinition,
        resolveModel: this.threadModelResolver({
          resolver: input.resolver,
          spec: input.spec,
          previous: input.previous,
          resuming: input.resuming,
          userMessage: input.userMessage,
          threadId: params.threadId,
          isRoot: false,
          subagentRequest: params.request,
          rootModel: rootModel === undefined ? undefined : modelSnapshotFromAgent(rootModel),
        }),
        threadId: params.threadId,
        title: params.request.name,
        sandbox: input.sandbox,
        // A sub-agent shares the sandbox, so it is gated by the same classifier.
        execApprovalGate: input.execApprovalGate,
        parent: params.parent,
        agentInfo: params.request,
        capabilities,
        lastUsedModel: null,
        resolveLastUsedModel: this.lastUsedModelResolver({
          resolver: input.resolver,
          spec: input.spec,
          lastUsedModel: null,
        }),
        tracing: input.tracing,
        logger: input.resolver.logger,
      });
    };
  }

  /** Returns the callback that rebuilds the model a thread last ran on, pinned: no routing. */
  private lastUsedModelResolver(input: {
    resolver: ITurnResourceResolver<TTurnCustom>;
    spec: AgentSpec;
    lastUsedModel: ModelSnapshot | null;
  }): AgentThreadConstructorInput['resolveLastUsedModel'] {
    const { resolver, spec, lastUsedModel } = input;
    if (lastUsedModel === null) {
      return null;
    }
    return () => resolver.resolveModel({ spec, carriedModel: lastUsedModel, routingInput: undefined });
  }

  /** Returns the callback that resolves the model this thread runs on. */
  private threadModelResolver(input: {
    resolver: ITurnResourceResolver<TTurnCustom>;
    spec: AgentSpec;
    previous: TurnRecord<TTurnCustom> | undefined;
    resuming: boolean;
    userMessage: UserMessage[] | undefined;
    threadId: string;
    isRoot: boolean;
    /** The delegated task a subagent routes on when it is created, and the model it was asked to run on. */
    subagentRequest: AgentInfo | undefined;
    /** The root's model, for a subagent that is neither routed nor saved. */
    rootModel: ModelSnapshot | undefined;
  }): AgentThreadConstructorInput['resolveModel'] {
    const { resolver, spec, threadId, subagentRequest } = input;
    const previousThread = input.previous?.snapshot.threads[threadId];
    const savedModel = previousThread?.model ?? undefined;
    // A new auto root routes on the conversation; a resumed one keeps its saved model. A named root uses its spec.
    if (input.isRoot) {
      const { model: specModel } = spec;
      const routes = specModel.type === AUTO_MODEL && !input.resuming;
      const routingInput: RouteInput | undefined = routes
        ? {
            threadId: MAIN_THREAD_ID,
            input: routingConversation(previousThread?.context ?? [], input.userMessage ?? []),
            kind: 'conversation',
            current: savedModel,
            candidateModels: routingCandidateModels({ spec, resolver }),
          }
        : undefined;
      const carriedModel = specModel.type === AUTO_MODEL && input.resuming ? savedModel : undefined;
      return () => resolver.resolveModel({ spec, carriedModel, routingInput });
    }
    const subagentModelOverride =
      subagentRequest?.model === undefined ? undefined : { name: subagentRequest.model, effort: null };
    // A new subagent routes on its task, falling back to the parent's model override, then the root's model.
    if (previousThread === undefined) {
      if (subagentRequest === undefined) {
        const error = new Error(
          `Unreachable: sub-agent ${threadId} was created without input instructions (its create request is missing)`,
        );
        resolver.logger.error('Sub-agent was created without input instructions', {
          thread_id: threadId,
          reportable_error: { error, extra: { thread_id: threadId } },
        });
        throw error;
      }
      // The classifier requires the name and input to classify the task.
      const routingInput: RouteInput = {
        threadId,
        input: `Name: ${subagentRequest.name}\n\nTask:\n${subagentRequest.input}`,
        kind: 'task',
        candidateModels: routingCandidateModels({ spec, resolver }),
      };
      return () =>
        resolver.resolveModel({ spec, carriedModel: subagentModelOverride ?? input.rootModel, routingInput });
    }
    // A subagent that already ran does not route again: saved model, then the parent's override, then the root's model.
    return () =>
      resolver.resolveModel({
        spec,
        carriedModel: savedModel ?? subagentModelOverride ?? input.rootModel,
        routingInput: undefined,
      });
  }
}
