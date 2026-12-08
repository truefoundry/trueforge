import type { Logger } from 'winston';
import { AgentHarnessError, InvalidAgentSendInputError } from '../errors';
import {
  EventType,
  newEventId,
  type MCPServerInitInfo,
  type ModelMessageEvent,
  type ToolApprovalPolicy,
  type ToolApprovalPolicyItem,
  type ToolResponseEvent,
  type TurnUserEvent,
  type UserMCPAuthContinueEvent,
  type UserMessage,
  type UserToolApprovalEvent,
  type UserToolApprovalPolicyEvent,
  type UserToolResponseEvent,
} from '../events/schema';
import type { LLMToolMessage } from '../llm/LLMTypes';
import { ToolSet } from '../mcp/ToolSet';
import { getOperationMetrics } from '../observability/operationMetrics';
import type { CodeModeApprovalHandle } from '../sandbox/codeMode/types';
import type { AgentExecutionTrace, AgentTracing } from '../tracing/AgentTracing';
import { onSignalAbort } from '../util/abort';
import { mergeAsyncGenerators, signalable, type Signalable } from '../util/promiseUtils';
import { AgentThread } from './AgentThread';
import {
  InternalEventType,
  type AgentThreadAppendContext,
  type AgentThreadEvent,
  type AgentThreadExecutionEvent,
  type AgentThreadExecutionResult,
  type ApplyUserEventsOutput,
  type InternalApprovalPolicyApplyEvent,
  type ThreadContextAppend,
} from './AgentThread.types';
import { CodeModeApprovalBroker } from './CodeModeApprovalBroker';
import {
  assistantMessageContentToStringForSubAgent,
  getThreadId,
  isInternalThreadDoneCancelled,
  isInternalThreadDoneError,
  isUserMessageBatch,
} from './contextUtils';
import type { CreateDynamicSubAgentThread } from './CreateDynamicSubAgentThread';
import { addAgentThreadMetrics, createEmptyAgentThreadMetrics, type AgentThreadMetrics } from './metrics';

export const DEFAULT_MAX_PARALLEL_SUB_AGENTS = 10;
const CANCELED_BECAUSE_USER_SENT_NEW_MESSAGE = 'Canceled because user sent a new message.';

function getActiveAgentThreads(agentThreads: Map<string, AgentThread>): AgentThread[] {
  const nodes = new Set(agentThreads.keys());
  const parentNodes = new Set(
    [...agentThreads.values()].map(a => a.parent?.thread_id).filter((a): a is string => Boolean(a)),
  );
  const leaves = [...nodes].filter(id => !parentNodes.has(id));
  if (leaves.length === 0) {
    throw new Error('We cannot have zero leave agents');
  }
  return leaves.map(id => {
    const agentThread = agentThreads.get(id);
    if (!agentThread) {
      throw new Error('unreachable');
    }
    return agentThread;
  });
}

/** Each thread counts once, the first time it is a leaf. Later loop steps run the same threads again. */
function countNewlyActiveThreads(threads: readonly AgentThread[], countedThreadIds: Set<string>): number {
  let started = 0;
  for (const thread of threads) {
    if (countedThreadIds.has(thread.threadId)) {
      continue;
    }
    countedThreadIds.add(thread.threadId);
    started += 1;
  }
  return started;
}

function wrapGeneratorWithTrace<T, TReturn = void, TNext = unknown>(
  trace: AgentExecutionTrace,
  generator: AsyncGenerator<T, TReturn, TNext>,
): AsyncGenerator<T, TReturn, TNext> {
  const wrapped: AsyncGenerator<T, TReturn, TNext> = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next(...[value]: [] | [TNext]) {
      return trace.runInContext(() => (value === undefined ? generator.next() : generator.next(value)));
    },
    return(value: TReturn | PromiseLike<TReturn>) {
      return trace.runInContext(() => generator.return(value));
    },
    throw(e: unknown) {
      return trace.runInContext(() => generator.throw(e));
    },
    [Symbol.asyncDispose]() {
      return generator[Symbol.asyncDispose]();
    },
  };
  return wrapped;
}

interface RootAgentSpanHandle {
  trace: AgentExecutionTrace;
  wrapThreadWithContext(thread: AgentThread, signal?: AbortSignal): AsyncGenerator<AgentThreadEvent>;
  setOutputFromEvent(chunk: AgentThreadEvent): void;
  finalize(thread: AgentThread, error?: unknown): void;
  end(): void;
}

function createRootAgentSpan(mainThread: AgentThread, tracing: AgentTracing): RootAgentSpanHandle {
  const trace = tracing.startRootSpan(
    JSON.stringify({ instructions: mainThread.definition.instruction, messages: mainThread.definition.messages }),
  );
  let rootAgentErrorMessage: string | undefined;
  let rootAgentCompleted = false;

  return {
    trace,
    wrapThreadWithContext(thread: AgentThread, signal?: AbortSignal) {
      return wrapGeneratorWithTrace(trace, thread.execute({ signal }));
    },
    setOutputFromEvent(chunk: AgentThreadEvent) {
      rootAgentCompleted = true;
      if (chunk.type === InternalEventType.AGENT_DONE) {
        if (isInternalThreadDoneError(chunk)) {
          rootAgentErrorMessage = chunk.error;
          trace.setOutput(JSON.stringify({ error: chunk.error }));
        } else if (isInternalThreadDoneCancelled(chunk)) {
          trace.setOutput(JSON.stringify({ cancelled: chunk.reason }));
        } else {
          const content = assistantMessageContentToStringForSubAgent(chunk.output.content);
          trace.setOutput(JSON.stringify({ result: content }));
        }
      }
    },
    finalize(thread: AgentThread, error?: unknown) {
      trace.setMetrics(thread.getAgentThreadMetrics());
      if (error) {
        trace.setError(error);
      } else if (rootAgentErrorMessage || !rootAgentCompleted) {
        trace.setError(rootAgentErrorMessage ?? 'Agent execution interrupted');
      } else {
        trace.setSuccess();
      }
    },
    end() {
      trace.end();
    },
  };
}

/** @internal Exported for sub-agent span finalization tests. */
export async function* wrapWithSubAgentSpan(
  parentTrace: AgentExecutionTrace,
  currentThread: AgentThread,
  signal?: AbortSignal,
): AsyncGenerator<AgentThreadEvent> {
  const agentInfo = currentThread.agentInfo;
  if (!agentInfo) {
    throw new Error('Sub-agent thread is missing agentInfo');
  }
  const subTrace = parentTrace.startSubAgent(agentInfo.name, JSON.stringify({ instructions: agentInfo.input }));
  const generator = wrapGeneratorWithTrace(subTrace, currentThread.execute({ signal }));

  try {
    for await (const event of generator) {
      if (event.type === InternalEventType.AGENT_DONE) {
        if (isInternalThreadDoneCancelled(event)) {
          subTrace.setOutput(JSON.stringify({ cancelled: event.reason }));
          subTrace.setMetrics(currentThread.getAgentThreadMetrics());
          subTrace.setError(event.reason);
        } else if (isInternalThreadDoneError(event)) {
          subTrace.setOutput(JSON.stringify({ error: event.error }));
          subTrace.setMetrics(currentThread.getAgentThreadMetrics());
          subTrace.setError(event.error);
        } else {
          const content = assistantMessageContentToStringForSubAgent(event.output.content);
          subTrace.setOutput(JSON.stringify({ result: content }));
          subTrace.setMetrics(currentThread.getAgentThreadMetrics());
          subTrace.setSuccess();
        }
        // end() only in finally so every path finalizes exactly once
      }
      yield event;
    }
  } catch (error) {
    subTrace.setError(error);
    throw error;
  } finally {
    subTrace.end();
  }
}

export interface AgentThreadOrchestratorInput {
  agentThreads: Map<string, AgentThread>;
  maxParallelSubAgents?: number;
  createDynamicSubAgentThread: CreateDynamicSubAgentThread;
  tracing: AgentTracing;
  logger: Logger;
  /** Inbox rows not yet in the snapshot. `execute` applies them. A rebuild passes these. */
  pendingTurnEvents: TurnUserEvent[];
  /**
   * MCP servers already initialized on an earlier turn. A later allow-session policy
   * is patched onto these records. This turn often does not emit `mcp.initialize` again.
   */
  mcpServers: MCPServerInitInfo[];
  /** Present when the turn's sandbox runs Code Mode with approvals on. */
  codeModeApprovals?: { approvalTimeoutMs: number } | undefined;
}

export class AgentThreadOrchestrator {
  private readonly agentThreads: Map<string, AgentThread>;
  private readonly maxParallelSubAgents: number;
  private readonly createDynamicSubAgentThread: CreateDynamicSubAgentThread;
  private readonly tracing: AgentTracing;
  private readonly logger: Logger;
  // Finished sub-agents removed from `agentThreads`; kept so the current run still includes them.
  private finishedSubAgentMetrics: AgentThreadMetrics = createEmptyAgentThreadMetrics();
  private readonly wakeSignal: Signalable = signalable();
  private readonly pendingTurnEvents: TurnUserEvent[];
  // Last-seen MCP server init records (by id)/
  private readonly mcpServerInitInfoById = new Map<string, MCPServerInitInfo>();
  /** Set when Code Mode approvals are on. Each live thread then owns its own broker. */
  private readonly codeModeApprovalTimeoutMs: number | undefined;

  constructor(params: AgentThreadOrchestratorInput) {
    this.maxParallelSubAgents = params.maxParallelSubAgents ?? DEFAULT_MAX_PARALLEL_SUB_AGENTS;
    this.agentThreads = params.agentThreads;
    this.createDynamicSubAgentThread = params.createDynamicSubAgentThread;
    this.tracing = params.tracing;
    this.logger = params.logger.child({ module: 'AgentThreadOrchestrator' });
    this.pendingTurnEvents = [...params.pendingTurnEvents];
    this.codeModeApprovalTimeoutMs = params.codeModeApprovals?.approvalTimeoutMs;
    for (const thread of this.agentThreads.values()) {
      this.attachCodeModeApprovalBroker(thread);
    }
    for (const server of params.mcpServers) {
      this.mcpServerInitInfoById.set(server.id, server);
    }
  }

  /** The broker for `threadId`, used by Sandbox to route a gated exec. */
  public getCodeModeApprovalHandle(threadId: string): CodeModeApprovalHandle | undefined {
    return this.agentThreads.get(threadId)?.getCodeModeApprovalBroker();
  }

  private attachCodeModeApprovalBroker(thread: AgentThread): void {
    if (this.codeModeApprovalTimeoutMs === undefined) {
      return;
    }
    thread.ensureCodeModeApprovalBroker({ approvalTimeoutMs: this.codeModeApprovalTimeoutMs });
  }

  private codeModeBrokers(): CodeModeApprovalBroker[] {
    if (this.codeModeApprovalTimeoutMs === undefined) {
      return [];
    }
    const brokers: CodeModeApprovalBroker[] = [];
    for (const thread of this.agentThreads.values()) {
      const broker = thread.getCodeModeApprovalBroker();
      if (broker !== undefined) {
        brokers.push(broker);
      }
    }
    return brokers;
  }

  private closeCodeModeApprovals(): void {
    for (const broker of this.codeModeBrokers()) {
      broker.close();
    }
  }

  public wake(): void {
    this.wakeSignal.notify();
  }

  /**
   * Billable totals since the last resume. Reset after a successful pause.
   * Each thread is counted once — a sub-agent moves from live → finished atomically.
   */
  public getMetrics(): AgentThreadMetrics {
    const total = createEmptyAgentThreadMetrics();
    addAgentThreadMetrics(total, this.finishedSubAgentMetrics);
    for (const thread of this.agentThreads.values()) {
      addAgentThreadMetrics(total, thread.getAgentThreadMetrics());
    }
    return total;
  }

  /** Zero this running phase so the next one does not bill it again. */
  public resetRunningPhaseMetrics(): void {
    this.finishedSubAgentMetrics = createEmptyAgentThreadMetrics();
    for (const thread of this.agentThreads.values()) {
      thread.resetRunningPhaseMetrics();
    }
  }

  private getMainThread(): AgentThread {
    for (const thread of this.agentThreads.values()) {
      if (!thread.parent) {
        return thread;
      }
    }
    throw new Error('Unreachable: no root thread found');
  }

  private getChildThreads(): AgentThread[] {
    return [...this.agentThreads.values()].filter(thread => thread.parent !== undefined);
  }

  private *sendToThread(
    threadId: string,
    messages: (UserToolApprovalEvent | UserToolResponseEvent | UserMCPAuthContinueEvent | LLMToolMessage)[],
  ): Generator<ApplyUserEventsOutput, void, unknown> {
    const thread = this.agentThreads.get(threadId);
    if (!thread) {
      throw new Error(`AgentThreadOrchestrator.sendToThread: unknown threadId ${threadId}`);
    }
    yield* thread.send(messages);
  }

  // Pure: every `server_name` must match an approval tool set on some thread. Returns one
  // error string per unknown name (empty when all valid). Applies nothing.
  private validateApprovalPolicies(policies: ToolApprovalPolicyItem[]): string[] {
    const knownServerNames = new Set<string>();
    for (const thread of this.agentThreads.values()) {
      for (const toolSet of thread.getToolSets().filter(t => t.supportsApprovals)) {
        knownServerNames.add(toolSet.name);
      }
    }

    const errors: string[] = [];
    policies.forEach((policy, index) => {
      if (!knownServerNames.has(policy.server_name)) {
        errors.push(`policies[${String(index)}]: unknown server_name '${policy.server_name}'`);
      }
    });
    return errors;
  }

  // Record each policy on its matching tool sets, then resolve any
  // already-pending approvals the policy now covers.
  // Last write wins for a given (server, tool).
  //
  // Emits one APPROVAL_POLICY_APPLY per policy event that includes:
  //  - per-thread context appends for approvals the policy covers;
  //  - one user.tool_approval per call already waiting on that policy;
  //  - MCP server patches with merged approval policies;
  //  - the policy event itself.
  private *applyApprovalPolicies(
    event: UserToolApprovalPolicyEvent,
  ): Generator<InternalApprovalPolicyApplyEvent, void, unknown> {
    const policies = event.policies;
    const affectedMcpServers = new Set(policies.map(p => p.server_name));
    const policiesByServer = new Map<string, Record<string, ToolApprovalPolicy>>();
    const context_appends: ThreadContextAppend[] = [];
    const toolApprovalEvents: UserToolApprovalEvent[] = [];

    for (const thread of this.agentThreads.values()) {
      let appliedAny = false;

      for (const policy of policies) {
        for (const toolSet of thread.getToolSets().filter(t => t.supportsApprovals)) {
          if (toolSet.name !== policy.server_name) {
            continue;
          }
          const existing = policiesByServer.get(toolSet.name) ?? {};
          existing[policy.name] = policy.policy;
          policiesByServer.set(toolSet.name, existing);
          appliedAny = true;
        }
      }
      if (!appliedAny) {
        continue;
      }

      const resolved = thread.toPolicyDecisionAppend(
        policiesByServer,
        // Consume time: do not clear pending approvals with a policy that has
        // already expired while queued.
        new Date(),
      );
      if (resolved !== undefined) {
        context_appends.push(resolved.append);
        toolApprovalEvents.push(...resolved.tool_approval_events);
      }
    }

    const mcp_servers_patches: MCPServerInitInfo[] = [];
    for (const record of this.mcpServerInitInfoById.values()) {
      if (!affectedMcpServers.has(record.name)) {
        continue;
      }
      const inbound = policiesByServer.get(record.name);
      const approval_policies =
        inbound === undefined ? record.approval_policies : { ...(record.approval_policies ?? {}), ...inbound };
      mcp_servers_patches.push({ ...record, approval_policies });
    }

    yield {
      type: InternalEventType.APPROVAL_POLICY_APPLY,
      event,
      context_appends,
      tool_approval_events: toolApprovalEvents,
      mcp_servers_patches,
    };

    // Apply the policies to the thread tool sets.
    for (const thread of this.agentThreads.values()) {
      for (const policy of policies) {
        for (const toolSet of thread.getToolSets().filter(t => t.supportsApprovals)) {
          if (toolSet.name !== policy.server_name) {
            continue;
          }
          toolSet.setApprovalPolicy(policy.name, policy.policy);
        }
      }
    }
    // Apply the context appends to the threads.
    for (const append of context_appends) {
      const thread = this.agentThreads.get(append.thread_id);
      if (!thread) {
        throw new Error(`AgentThreadOrchestrator.applyApprovalPolicies: unknown threadId ${append.thread_id}`);
      }
      thread.applyContextAppend(append);
    }
    // Apply the MCP server patches to the MCP server init info.
    for (const server of mcp_servers_patches) {
      this.mcpServerInitInfoById.set(server.id, server);
    }
  }

  /**
   * Applies queued policy events once the root has finished, leaving every other queued event alone.
   *
   * The mailbox is drained at the top of a batch, so a policy that arrived while the root was
   * finishing is only ever seen if another batch follows. Code Mode makes that the common case: the
   * turn never pauses for a gated call, so the grant lands mid-batch and the root is usually done by
   * the time it would be read. Dropping it leaves the grant on the live tool sets but unrecorded, so
   * the next turn starts without it and asks again.
   */
  private *flushApprovalPolicies(): Generator<InternalApprovalPolicyApplyEvent, void, unknown> {
    const queued: UserToolApprovalPolicyEvent[] = [];
    for (let index = this.pendingTurnEvents.length - 1; index >= 0; index -= 1) {
      const event = this.pendingTurnEvents[index];
      if (event?.type === EventType.USER_TOOL_APPROVAL_POLICY) {
        queued.unshift(event);
        this.pendingTurnEvents.splice(index, 1);
      }
    }
    for (const event of queued) {
      yield* this.applyApprovalPolicies(event);
    }
  }

  // Validate decisions against both committed context and decisions already accepted into the
  // turn-level queue. Pure + synchronous: returns every validation error and the validated
  // Code Mode approval event ids without mutating state.
  private validateDecisionEvents(messages: (UserToolApprovalEvent | UserToolResponseEvent)[]): {
    errors: string[];
    codeModeEventIds: Set<string>;
  } {
    const grouped = new Map<string, typeof messages>();
    const validationErrors: string[] = [];
    const codeModeEventIds = new Set<string>();
    const seenCodeModeToolCallIds = new Set<string>();
    for (const event of this.pendingTurnEvents) {
      if (event.type === EventType.USER_TOOL_APPROVAL_POLICY || event.type === EventType.USER_MCP_AUTH_CONTINUE) {
        continue;
      }
      const queued = grouped.get(event.thread_id) ?? [];
      queued.push(event);
      grouped.set(event.thread_id, queued);
    }

    const affectedThreads = new Set<string>();
    for (const msg of messages) {
      const threadId = msg.thread_id;
      if (!this.agentThreads.has(threadId)) {
        validationErrors.push(`unknown thread_id: ${threadId}`);
        continue;
      }
      // A Code Mode call is not in any thread's pending set, so the broker vouches for it
      // on its originating thread. Only `user.tool_approval` applies, and a duplicate in the
      // same batch is rejected up front.
      if (
        msg.type === EventType.USER_TOOL_APPROVAL &&
        this.agentThreads
          .get(threadId)
          ?.getCodeModeApprovalBroker()
          ?.owns({ threadId, toolCallId: msg.tool_call_id }) === true
      ) {
        if (seenCodeModeToolCallIds.has(msg.tool_call_id)) {
          validationErrors.push(`thread ${threadId}: duplicate decision for tool_call_id ${msg.tool_call_id}`);
          continue;
        }
        seenCodeModeToolCallIds.add(msg.tool_call_id);
        codeModeEventIds.add(msg.id);
        continue;
      }
      const batch = grouped.get(threadId) ?? [];
      batch.push(msg);
      grouped.set(threadId, batch);
      affectedThreads.add(threadId);
    }

    for (const threadId of affectedThreads) {
      const thread = this.agentThreads.get(threadId);
      if (!thread) {
        throw new Error(`AgentThreadOrchestrator.send: unknown threadId ${threadId}`);
      }
      try {
        thread.validateSendInput(grouped.get(threadId) ?? []);
      } catch (e) {
        if (e instanceof AgentHarnessError && e.code === 'invalid_send_input') {
          validationErrors.push(`thread ${threadId}: ${e.message}`);
        } else {
          throw e;
        }
      }
    }
    return { errors: validationErrors, codeModeEventIds };
  }

  public send(input: UserMessage[]): AsyncGenerator<AgentThreadAppendContext, void, unknown>;
  public send(input: TurnUserEvent[]): AsyncGenerator<TurnUserEvent[], void, unknown>;
  public async *send(
    input: UserMessage[] | TurnUserEvent[],
  ): AsyncGenerator<AgentThreadAppendContext | TurnUserEvent[], void, unknown> {
    if (input.length === 0) {
      return;
    }

    if (isUserMessageBatch(input)) {
      // A new turn may be created while the previous turn is running or paused:
      // release any parked Code Mode calls without closing the broker for the upcoming
      // `execute()`, cancel live children, close their open parent calls, then append
      // the new user input to the main thread immediately.
      for (const broker of this.codeModeBrokers()) {
        broker.cancelPending(CANCELED_BECAUSE_USER_SENT_NEW_MESSAGE);
      }
      const messages = input;
      const mainThread = this.getMainThread();
      const toolIdToClosureMessages = new Map<string, LLMToolMessage>();
      for (const thread of this.getChildThreads()) {
        for (const event of thread.cancel(CANCELED_BECAUSE_USER_SENT_NEW_MESSAGE)) {
          yield event;
          if (event.completion) {
            const toolMessage = event.completion.send_to_parent;
            toolIdToClosureMessages.set(toolMessage.tool_call_id, toolMessage);
          }
        }
      }
      yield* mainThread.closeAllOpenToolCalls({
        toolIdToClosureMessages,
        defaultToolClosureContent: CANCELED_BECAUSE_USER_SENT_NEW_MESSAGE,
      });

      yield* mainThread.sendUserMessages(messages);
      return;
    }

    const events = input;
    const decisions: (UserToolApprovalEvent | UserToolResponseEvent)[] = [];
    for (const event of events) {
      switch (event.type) {
        case EventType.USER_MCP_AUTH_CONTINUE:
        case EventType.USER_TOOL_APPROVAL_POLICY:
          break;
        case EventType.USER_TOOL_APPROVAL:
        case EventType.USER_TOOL_RESPONSE:
          // UserToolApproval | UserToolResponse.
          decisions.push(event);
          break;
        default: {
          const _exhaustive: never = event;
          throw new Error(`Unsupported turn user event: ${JSON.stringify(_exhaustive)}`);
        }
      }
    }

    // All-or-nothing validation up front: collect every decision and policy error before rejecting.
    const { errors: decisionErrors, codeModeEventIds } = this.validateDecisionEvents(decisions);
    const policyErrors = this.validateApprovalPolicies(
      events.flatMap(event => (event.type === EventType.USER_TOOL_APPROVAL_POLICY ? event.policies : [])),
    );
    const validationErrors = [
      ...decisionErrors.map(error => `invalid decision: ${error}`),
      ...policyErrors.map(error => `invalid approval policy: ${error}`),
    ];
    if (validationErrors.length > 0) {
      throw new InvalidAgentSendInputError(validationErrors.join('; '));
    }

    if (events.length === 0) {
      return;
    }
    // Persist every event, but settle Code Mode decisions here rather than queueing them: the
    // mailbox only drains between batches, and the script's thread is blocked inside a tool call
    // until it is answered. Validated Code Mode events are never pushed to `pendingTurnEvents`,
    // even if their timer or exec settled while `yield events` was persisting.
    yield events;
    for (const event of events) {
      if (codeModeEventIds.has(event.id)) {
        this.resolveCodeModeApproval(event);
        continue;
      }
      if (event.type === EventType.USER_TOOL_APPROVAL_POLICY) {
        this.grantCodeModePolicies(event.policies);
      }
      this.pendingTurnEvents.push(event);
    }
  }

  /**
   * Makes a remembered allow count for Code Mode now, for the same reason a decision is settled
   * inline: a script parked on a gated call keeps its thread inside the exec, so the batch never
   * settles and the mailbox never drains. Waiting for the drain would leave the call parked until
   * the exec timed out, which reads as the grant doing nothing.
   *
   * Only the Code Mode half runs early. The rest of the grant (context appends and MCP server
   * patches) still waits for the drain, so what the model sees is unchanged.
   */
  private grantCodeModePolicies(policies: UserToolApprovalPolicyEvent['policies']): void {
    if (this.codeModeApprovalTimeoutMs === undefined) {
      return;
    }
    // Collapse duplicates in one batch with last-write-wins before checking applicability,
    // matching `applyApprovalPolicies`.
    const effectiveByServer = new Map<string, Map<string, ToolApprovalPolicyItem>>();
    for (const policy of policies) {
      const serverPolicies = effectiveByServer.get(policy.server_name) ?? new Map<string, ToolApprovalPolicyItem>();
      serverPolicies.set(policy.name, policy);
      effectiveByServer.set(policy.server_name, serverPolicies);
    }
    const asOf = new Date();
    for (const serverPolicies of effectiveByServer.values()) {
      for (const item of serverPolicies.values()) {
        // The gate a script hits is the tool set's own policy, so a later call in the same run is
        // only auto-allowed once this is set.
        for (const thread of this.agentThreads.values()) {
          for (const toolSet of thread.getToolSets()) {
            if (toolSet.supportsApprovals && toolSet.name === item.server_name) {
              toolSet.setApprovalPolicy(item.name, item.policy);
            }
          }
        }
        if (!ToolSet.isPolicyApplicable(item.policy, asOf)) {
          continue;
        }
        for (const broker of this.codeModeBrokers()) {
          broker.resolve({
            toolCallIds: broker.pendingIdsForTool({
              serverName: item.server_name,
              toolName: item.name,
            }),
            decision: { status: 'allow' },
          });
        }
      }
    }
  }

  /** Settles a Code Mode approval inline. True when this event was resolved on the broker. */
  private resolveCodeModeApproval(event: TurnUserEvent): boolean {
    if (event.type !== EventType.USER_TOOL_APPROVAL) {
      return false;
    }
    const broker = this.agentThreads.get(event.thread_id)?.getCodeModeApprovalBroker();
    if (broker === undefined) {
      return false;
    }
    return (
      broker.resolve({
        threadId: event.thread_id,
        toolCallIds: [event.tool_call_id],
        decision: event.approval,
      }) > 0
    );
  }

  /** Reports completion so the Code Mode drain can stop with the batch it was merged into. */
  private async *countingThread(
    events: AsyncGenerator<AgentThreadEvent>,
    onSettled: () => void,
  ): AsyncGenerator<AgentThreadEvent> {
    try {
      yield* events;
    } finally {
      onSettled();
    }
  }

  /**
   * Streams Code Mode approval cards and their outcomes alongside the running threads, so a card
   * reaches the client while the thread that triggered it is still blocked in its tool call.
   *
   * Returns with the batch: `mergeAsyncGenerators` only finishes once every source does, so
   * parking here forever would hold the merge open after the threads were done.
   */
  private async *drainCodeModeApprovals(params: {
    batchSettled: Signalable;
    isBatchSettled: () => boolean;
  }): AsyncGenerator<AgentThreadEvent> {
    for (;;) {
      yield* this.flushCodeModeEvents();
      if (params.isBatchSettled()) {
        return;
      }
      const waiters = this.codeModeBrokers().map(broker => broker.waitForChange());
      if (waiters.length === 0) {
        await params.batchSettled.wait();
        continue;
      }
      await Promise.race([...waiters, params.batchSettled.wait()]);
    }
  }

  /** Flushes any Code Mode approval or outcome events still buffered on live threads. */
  private *flushCodeModeEvents(): Generator<AgentThreadExecutionEvent, void, unknown> {
    for (const thread of this.agentThreads.values()) {
      yield* this.flushCodeModeEventsFor(thread);
    }
  }

  private *flushCodeModeEventsFor(thread: AgentThread): Generator<AgentThreadExecutionEvent, void, unknown> {
    const broker = thread.getCodeModeApprovalBroker();
    if (broker === undefined) {
      return;
    }
    for (const event of broker.drain()) {
      yield event;
    }
  }

  private async *processAgentStreamChunk(
    chunk: AgentThreadEvent,
    signal: AbortSignal,
  ): AsyncGenerator<AgentThreadExecutionEvent, void, unknown> {
    if (chunk.type === InternalEventType.PASSTHROUGH) {
      yield chunk.event;
      return;
    }

    if (!('thread_id' in chunk) || chunk.thread_id == null) {
      yield chunk;
      return;
    }

    switch (chunk.type) {
      case EventType.MCP_INITIALIZE:
        yield chunk;
        for (const server of chunk.mcp_servers) {
          this.mcpServerInitInfoById.set(server.id, server);
        }
        return;
      case EventType.TOOL_APPROVAL_REQUIRED:
      case EventType.TOOL_RESPONSE_REQUIRED:
        yield chunk;
        return;
      case InternalEventType.AGENT_DONE: {
        const currentThread = this.agentThreads.get(chunk.thread_id);
        if (!currentThread) {
          throw new Error('unreachable');
        }
        if (chunk.parent) {
          const parentThread = this.agentThreads.get(chunk.parent.thread_id);
          if (!parentThread) {
            throw new Error('unreachable: parent thread missing');
          }
          const subAgentToolIsOpen = parentThread.hasOpenToolCallId(chunk.parent.tool_call_id);
          if (subAgentToolIsOpen) {
            const parentToolResponse: ToolResponseEvent = {
              type: EventType.TOOL_RESPONSE,
              id: newEventId(),
              created_at: new Date().toISOString(),
              thread_id: chunk.parent.thread_id,
              tool_call_id: chunk.send_to_parent.tool_call_id,
              content: '',
            };
            yield parentToolResponse;
            yield* this.sendToThread(chunk.parent.thread_id, [chunk.send_to_parent]);
          }
          yield chunk;
          yield* this.flushCodeModeEventsFor(currentThread);
          currentThread.closeCodeModeApprovals();
          // Move metrics to the finished bucket and drop the live entry with no `yield` between,
          // so getMetrics() counts this sub-agent once. After `yield chunk` per durable-state.
          addAgentThreadMetrics(this.finishedSubAgentMetrics, currentThread.getAgentThreadMetrics());
          this.agentThreads.delete(chunk.thread_id);
          return;
        }
        yield chunk;
        return;
      }
      case InternalEventType.AGENT_CREATE_SUBAGENT: {
        const currentThread = this.agentThreads.get(chunk.thread_id);
        if (!currentThread) {
          throw new Error('unreachable');
        }
        const parent = {
          tool_call_id: chunk.tool_call_id,
          thread_id: chunk.thread_id,
        };
        const subAgentThreadId = getThreadId();
        const subAgentThread = await this.createDynamicSubAgentThread({
          parentDefinition: currentThread.definition,
          request: chunk.agent_info,
          threadId: subAgentThreadId,
          parent,
          signal,
        });
        this.attachCodeModeApprovalBroker(subAgentThread);
        yield {
          type: EventType.THREAD_CREATED,
          id: newEventId(),
          agent_info: chunk.agent_info,
          created_at: new Date().toISOString(),
          parent,
          title: chunk.agent_info.name,
          thread_id: subAgentThreadId,
        };
        this.agentThreads.set(subAgentThreadId, subAgentThread);
        return;
      }
      default:
        yield chunk;
        return;
    }
  }

  public async *execute({
    signal,
    turnStatus = 'running',
  }: {
    signal: AbortSignal;
    /**
     * Status of the turn being executed. A rebuild passes `paused` so the first
     * runnable batch persists `running`. A fresh execute starts `running`.
     */
    turnStatus?: 'running' | 'paused' | undefined;
  }): AsyncGenerator<AgentThreadExecutionEvent, AgentThreadExecutionResult, unknown> {
    const { agentThreads } = this;

    let caughtError: unknown;
    let output: ModelMessageEvent | null = null;
    let rootAgentError: AgentThreadExecutionResult['root_agent_error'];
    let rootFinished = false;
    let turnPaused = turnStatus === 'paused';
    if (turnPaused) {
      this.logger.info('Executing paused turn', { pendingEventCount: this.pendingTurnEvents.length });
    }

    const mainThread = this.getMainThread();
    const rootSpan = createRootAgentSpan(mainThread, this.tracing);

    // Abort closes the Code Mode broker immediately so any script parked on a gated call
    // settles with `turn_ended` instead of holding its `sandbox_exec` open until timeout.
    const handleAbort = (): void => {
      this.closeCodeModeApprovals();
      this.wakeSignal.notify();
    };
    onSignalAbort(signal, handleAbort);

    const done = (): AgentThreadExecutionResult => ({
      status: 'done',
      output,
      root_agent_error: rootAgentError,
    });
    // Read through a function so flow analysis doesn't narrow these across awaits / loop
    // back-edges: `signal.aborted` can flip during `await wake.wait()` (abort callback), and
    // `rootFinished` is set deep inside the batch loop.
    const isAborted = (): boolean => signal.aborted;
    const rootSettled = (): boolean => rootFinished || rootAgentError !== undefined;
    const countedThreadIds = new Set<string>();
    try {
      for (;;) {
        if (isAborted() || rootSettled()) {
          if (!isAborted()) {
            yield* this.flushCodeModeEvents();
            this.closeCodeModeApprovals();
            yield* this.flushApprovalPolicies();
          }
          return done();
        }

        // splice returns the current items and leaves the queue empty before the body runs.
        // A send during a yield pushes onto that empty queue and waits for the next loop.
        for (const event of this.pendingTurnEvents.splice(0)) {
          switch (event.type) {
            case EventType.USER_TOOL_APPROVAL_POLICY:
              yield* this.applyApprovalPolicies(event);
              break;
            case EventType.USER_TOOL_APPROVAL:
            case EventType.USER_TOOL_RESPONSE: {
              if (this.resolveCodeModeApproval(event)) {
                break;
              }
              // Replayed from the inbox after a rebuild: a Code Mode decision's inbox row is
              // never consumed by a thread, and the sandbox run that asked for it is long gone.
              // Dropping it keeps the rebuild from failing on a decision nothing can apply.
              if (this.agentThreads.get(event.thread_id)?.hasOpenToolCallId(event.tool_call_id) !== true) {
                this.logger.warn('Dropping a decision whose tool call is no longer open', {
                  thread_id: event.thread_id,
                  tool_call_id: event.tool_call_id,
                });
                break;
              }
              yield* this.sendToThread(event.thread_id, [event]);
              break;
            }
            case EventType.USER_MCP_AUTH_CONTINUE: {
              // Persist once, then apply only to auth-waiting threads (yield-before-apply).
              const waitingThreads = [...this.agentThreads.values()].filter(thread => thread.isPendingMCPAuth());
              yield {
                type: InternalEventType.MCP_AUTH_CONTINUE,
                event,
                thread_ids: waitingThreads.map(thread => thread.threadId),
              };
              for (const thread of waitingThreads) {
                yield* this.sendToThread(thread.threadId, [event]);
              }
              break;
            }
          }
        }

        const active = getActiveAgentThreads(agentThreads);
        const startedCount = countNewlyActiveThreads(active, countedThreadIds);
        if (startedCount > 0) {
          getOperationMetrics()?.recordActiveThreads({ count: startedCount });
        }
        const runnable = active.filter(thread => thread.isRunnable());

        if (runnable.length === 0) {
          yield* this.flushCodeModeEvents();
          if (!turnPaused) {
            yield { type: InternalEventType.TURN_STATE, transition: { status: 'paused' } };
            turnPaused = true;
          }
          await this.wakeSignal.wait();
          if (isAborted()) {
            return done();
          }
          continue;
        }

        if (turnPaused) {
          yield { type: InternalEventType.TURN_STATE, transition: { status: 'running' } };
          turnPaused = false;
        }

        for (let i = 0; i < runnable.length; i += this.maxParallelSubAgents) {
          const batch = runnable.slice(i, i + this.maxParallelSubAgents);
          let liveThreads = batch.length;
          const batchSettled: Signalable = signalable();
          const generators = batch.map(thread => {
            const threadEvents = thread.parent
              ? wrapWithSubAgentSpan(rootSpan.trace, thread, signal)
              : rootSpan.wrapThreadWithContext(thread, signal);
            return this.countingThread(threadEvents, () => {
              liveThreads -= 1;
              if (liveThreads === 0) {
                batchSettled.notify();
              }
            });
          });
          if (this.codeModeApprovalTimeoutMs !== undefined) {
            generators.push(
              this.drainCodeModeApprovals({
                batchSettled,
                isBatchSettled: () => liveThreads === 0,
              }),
            );
          }

          for await (const chunk of mergeAsyncGenerators(generators, this.logger)) {
            switch (chunk.type) {
              case InternalEventType.AGENT_DONE: {
                // Root-thread AGENT_DONE finalizes the turn: capture trace output before routing
                // and record the terminal result after. Sub-agent done routes like any other event
                // (its span finalizes in wrapWithSubAgentSpan), so would overwrite root output.
                if (!chunk.parent) {
                  rootSpan.setOutputFromEvent(chunk);
                }
                yield* this.processAgentStreamChunk(chunk, signal);
                if (!chunk.parent) {
                  rootFinished = true;
                  if (isInternalThreadDoneError(chunk)) {
                    rootAgentError = { error: chunk.error, output: chunk.output };
                  } else {
                    output = chunk.output;
                  }
                }
                break;
              }

              default: {
                yield* this.processAgentStreamChunk(chunk, signal);
                break;
              }
            }
          }
          if (!isAborted()) {
            yield* this.flushCodeModeEvents();
          }

          if (rootSettled() || isAborted()) {
            break;
          }
        }
      }
    } catch (error) {
      caughtError = error;
      throw error;
    } finally {
      signal.removeEventListener('abort', handleAbort);
      this.closeCodeModeApprovals();
      rootSpan.finalize(mainThread, caughtError);
      rootSpan.end();
    }
  }
}
