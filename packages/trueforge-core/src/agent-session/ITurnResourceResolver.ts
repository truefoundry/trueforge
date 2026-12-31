import type { Logger } from 'winston';
import type { IArtifactsProvider } from '../core/artifacts/ArtifactsProvider';
import type { AgentCapability } from '../core/capabilities/AgentCapability';
import type { IChannelAdapter } from '../core/channels/ChannelAdapter';
import type { DecisionModel } from '../core/decision/IDecisionModel';
import type { ApprovalDecisionDeny } from '../core/events/schema';
import type { RouteInput } from '../core/modelRouting/router';
import type { AgentDefinition } from '../core/runtime/AgentDefinition';
import type { AgentInfo, ModelResolution, ModelSnapshot } from '../core/runtime/AgentThread.types';
import type { HarnessSandbox, SandboxInfo } from '../core/sandbox/Sandbox';
import type { AgentTracing } from '../core/tracing/AgentTracing';
import type { IWebSearchProvider } from '../core/web-search/WebSearchProvider';
import type { TurnRecord } from './models/TurnRecord';
import type { AgentSpec } from './schemas/agentSpec';
/** What a turn does where it would otherwise pause for the user. A null field pauses. `TurnSnapshot` stores each field. */
export interface UserInputPolicy {
  /** Denies an approval request without asking anyone. */
  approval_auto_response: ApprovalDecisionDeny | null;
  /** Denies a call to an MCP server that needs OAuth, without asking anyone to sign in. */
  mcp_auth_auto_response: ApprovalDecisionDeny | null;
  /** `false` withholds the `ask_user_question` tool; `null` follows the agent spec. */
  ask_user_questions: false | null;
}

/** Result of {@link ITurnResourceResolver.resolveAgentDefinition}. */
export interface ResolvedAgentDefinition {
  definition: AgentDefinition;
  extraCapabilities?: AgentCapability[] | undefined;
}

/**
 * Per-run wiring contract consumed by SessionHandle.createTurn(). Implementations hold
 * per-request state (secrets, providers, caches) freely.
 */
export interface ITurnResourceResolver<TTurnCustom extends object = Record<string, never>> {
  /** Maximum sub-agent threads executed in parallel per turn. Defaults to 10. */
  readonly maxParallelSubAgents?: number;
  /**
   * Host web-search backend. When set and `config.web_search.enabled`, builtins
   * register search/fetch system tools. Omit when the host has no provider configured.
   */
  readonly webSearchProvider?: IWebSearchProvider | undefined;
  /** Host artifacts provider for this turn. When set, a root thread with a sandbox gets `push_artifact`. */
  readonly artifactsProvider?: IArtifactsProvider | undefined;
  /** The tenant's decision model. When set, it classifies shell commands before they run; undefined leaves `exec` ungated. */
  readonly decisionModel: DecisionModel | undefined;
  /** How sure the decision model must be that a shell command is safe for it to run without asking. Defaults to 0.6. */
  readonly execApprovalMinConfidence?: number | undefined;
  /** Set for a turn started from a channel message; the root thread then gets channel tools. */
  readonly channelAdapter: IChannelAdapter | undefined;
  /** Forwarded to AgentThread / orchestrator / RemoteMCP. */
  readonly logger: Logger;
  /** Whether model routing is available for this turn's tenant. A spec whose model is `auto` needs it. */
  readonly autoModelRouterAvailable: boolean;
  /** The tenant's allowed models for routing (`provider/model`); empty when routing is off. */
  readonly routingCandidateModels: readonly string[];
  /** Called exactly once per run, before any other method. */
  createTracing(): AgentTracing;
  /**
   * Look up the live AgentSpec for a named (ref) session agent.
   * Value sessions use the stored spec and never call this.
   */
  resolveAgentSpec(input: { agent_id: string }): Promise<AgentSpec>;
  /**
   * Called exactly once per run, before any thread is built; the harness holds
   * the result and shares the same reference across all threads. Return
   * undefined when the run needs no sandbox. `existing` carries the previous
   * turn's sandbox info for cross-turn reattach.
   */
  resolveSandbox(input: {
    spec: AgentSpec;
    existing?: SandboxInfo | undefined;
    previousTurn?: TurnRecord<TTurnCustom> | undefined;
    signal: AbortSignal;
    tracing: AgentTracing;
  }): Promise<HarnessSandbox | undefined>;
  /**
   * Called once per thread (rebuild or live sub-agent spawn); calls for different
   * threads may overlap, so implementations must be concurrency-safe.
   * `agent_info` is set for sub-agent threads. `previousTurn` is read-only:
   * branch on it, but never load state into capabilities — return blank
   * instances; the AgentThread constructor is the sole hydration path.
   * `extraCapabilities` are appended after the built-in capabilities.
   */
  resolveAgentDefinition(input: {
    spec: AgentSpec;
    agent_info?: AgentInfo | undefined;
    previousTurn?: TurnRecord<TTurnCustom> | undefined;
    userInputPolicy: UserInputPolicy | undefined;
    signal: AbortSignal;
    tracing: AgentTracing;
  }): Promise<ResolvedAgentDefinition>;
  /**
   * The model a thread runs on, first match wins: the model the router picks for `routingInput`, else `carriedModel`,
   * else a fixed spec's own model. Without `routingInput` nothing is routed, so `carriedModel` alone rebuilds exactly
   * that model. Throws when an auto spec ends up with none.
   */
  resolveModel(input: {
    spec: AgentSpec;
    /** The model to run on when nothing is routed: a saved one, or the root's for a subagent. */
    carriedModel: ModelSnapshot | undefined;
    /** What to route on; undefined to not route. */
    routingInput: RouteInput | undefined;
  }): Promise<ModelResolution>;
  /**
   * Stop the sandbox VM (kill what it runs, keep its files) when the turn ends or is cancelled.
   * Does nothing when the turn was offloaded or frozen for the next turn. Separate from close()
   * because close() runs on every exit path, while this depends on how the turn ended.
   * Best-effort and idempotent; never throws.
   */
  stopSandbox(): Promise<void>;
  /**
   * Release per-run resources. Called by the harness at the end of the run:
   * by TurnHandle.stream() in its finally (AFTER the terminal state write), or by
   * SessionHandle.createTurn() when it throws before a TurnHandle exists — so resources acquired
   * during a failed run (e.g. a sandbox VM) are still released. Best-effort:
   * the harness logs and swallows errors — close() can never flip a terminal
   * state or fail the turn. Must be idempotent. The resolver owns cleanup
   * because it owns acquisition: the run flow calls this one method without
   * knowing what was resolved.
   */
  close(): Promise<void>;
}
