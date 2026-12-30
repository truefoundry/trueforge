import type { Logger } from 'winston';
import type { IArtifactsProvider } from '../core/artifacts/ArtifactsProvider';
import type { AgentCapability } from '../core/capabilities/AgentCapability';
import type { IChannelAdapter } from '../core/channels/ChannelAdapter';
import type { DecisionModel } from '../core/decision/IDecisionModel';
import { AgentHarnessError } from '../core/errors';
import type { ToolApprovalPolicy } from '../core/events/schema';
import type { ILLM } from '../core/llm/ILLM';
import type { ModelParams } from '../core/llm/model';
import type { VercelAIProviderName } from '../core/llm/VercelAILLM';
import type { ToolSource } from '../core/mcp/IMCPServer';
import { RemoteMCP, type McpConnection } from '../core/mcp/RemoteMCP';
import type { ToolSelectorConfig } from '../core/mcp/ToolSelectorPolicy';
import {
  DEFAULT_DISABLE_TOOLS,
  DEFAULT_ENABLE_TOOLS,
  DEFAULT_PRELOAD_TOOLS,
  DEFAULT_REQUIRE_APPROVAL_FOR_TOOLS,
} from '../core/mcp/toolSelectors';
import { ToolSet } from '../core/mcp/ToolSet';
import {
  createModelRouter,
  type ModelRouterConfig,
  type RouteInput,
  type RoutingResult,
} from '../core/modelRouting/router';
import type { AgentModel } from '../core/runtime/AgentModel';
import type { AgentInfo, ModelResolution, ModelSnapshot } from '../core/runtime/AgentThread.types';
import { SANDBOX_MCP_SERVER_ID, type HarnessSandbox, type SandboxInfo } from '../core/sandbox/Sandbox';
import type { AgentTracing } from '../core/tracing/AgentTracing';
import { NOOP_AGENT_TRACING } from '../core/tracing/NoopAgentTracing';
import { onSignalAbort } from '../core/util/abort';
import type { IWebSearchProvider } from '../core/web-search/WebSearchProvider';
import type { ITurnResourceResolver, ResolvedAgentDefinition } from './ITurnResourceResolver';
import { MAIN_THREAD_ID, type TurnRecord } from './models/TurnRecord';
import type { AgentSpec } from './schemas/agentSpec';
import { CancellationReason } from './schemas/turn';
import { isTurnOffloadReason } from './TurnHandle';

/**
 * Factory that creates a Sandbox handle for a run (reattach via
 * existingSandboxId). `spec` carries the sandbox-relevant agent settings
 * (e.g. config.sandbox.file_downloads) so implementations can shape the
 * Sandbox per run without the factory type growing a field per option.
 */
export type TurnSandboxFactory = (input: {
  spec: AgentSpec;
  existingSandboxId?: string | undefined;
  signal: AbortSignal;
  tracing: AgentTracing;
}) => Promise<HarnessSandbox>;

function specWantsSandbox(spec: AgentSpec): boolean {
  return spec.config.sandbox.enabled;
}

/** A saved effort replaces the freshly resolved one. `null` means the thread ran with none. */
function applySavedEffort(baseParams: ModelParams, effort: string | null | undefined): ModelParams {
  if (effort === undefined) {
    return baseParams;
  }
  if (effort === null) {
    const params = { ...baseParams };
    delete params.reasoning_effort;
    return params;
  }
  return { ...baseParams, reasoning_effort: effort };
}

export const TRUEFORGE_MCP_ID = 'trueforge:mcp';

const TRUEFORGE_MCP_SELECTORS: ToolSelectorConfig = {
  enableTools: DEFAULT_ENABLE_TOOLS,
  disableTools: DEFAULT_DISABLE_TOOLS,
  preloadTools: DEFAULT_PRELOAD_TOOLS,
  requireApprovalForTools: DEFAULT_REQUIRE_APPROVAL_FOR_TOOLS,
};

function toSelectors(entry: {
  enable_tools: string[];
  disable_tools: string[];
  preload_tools: string[];
  require_approval_for_tools: string[];
}): ToolSelectorConfig {
  return {
    enableTools: entry.enable_tools,
    disableTools: entry.disable_tools,
    preloadTools: entry.preload_tools,
    requireApprovalForTools: entry.require_approval_for_tools,
  };
}

/**
 * Batteries-included base implementation. Construct-and-go for the default
 * behavior; subclass and override to customize (tool sources, sandbox,
 * tracing).
 */
interface ResolvedModel {
  modelClient: ILLM;
  defaultModelParams: ModelParams;
  modelProperties?: AgentModel['properties'];
  /** Explicit `undefined` when the host has no provider label for the model call series. */
  providerType: VercelAIProviderName | undefined;
}

export class TurnResourceResolver<
  TTurnCustom extends object = Record<string, never>,
> implements ITurnResourceResolver<TTurnCustom> {
  readonly #sources = new Map<string, Promise<ToolSource>>();
  readonly #models = new Map<string, Promise<ResolvedModel>>();
  #sandbox?: HarnessSandbox | undefined;
  #signal?: AbortSignal | undefined;
  #stopPromise?: Promise<void> | undefined;
  readonly maxParallelSubAgents?: number;
  readonly autoModelRouterAvailable: boolean;
  readonly #routeModel: ((route: RouteInput) => Promise<RoutingResult>) | undefined;

  constructor(
    protected readonly deps: {
      /** Model name → client and defaults. Called once per model name per turn; may load provider config. */
      llm: (model: string) => Promise<ResolvedModel>;
      /**
       * MCP id → connection. Spec servers use their name as the id.
       * {@link TRUEFORGE_MCP_ID} is the built-in management server; return undefined when this turn
       * should not mount it. Throw for an unknown spec server. Called once per distinct id per turn.
       */
      mcp: (id: string) => Promise<McpConnection | undefined>;
      mcpRequestTimeoutMs: number;
      mcpConnectTimeoutMs: number;
      mcpMaxResponseBytes?: number | undefined;
      maxParallelSubAgents?: number;
      /** One sandbox type per runtime. Omit = no sandbox support. */
      sandboxProvider?: TurnSandboxFactory | undefined;
      /**
       * Named-agent lookup (registry id → live AgentSpec). Required when a
       * session is bound by reference; omit only if all sessions use inline agents.
       */
      agent?: ((agentId: string) => Promise<AgentSpec>) | undefined;
      /** Host web-search backend; omit when not configured. */
      webSearchProvider?: IWebSearchProvider | undefined;
      /** Host artifacts provider for this turn; omit when artifacts are off. */
      artifactsProvider?: IArtifactsProvider | undefined;
      /** The tenant's decision model, used for model routing and exec approval; undefined leaves `exec` ungated. */
      decisionModel: DecisionModel | undefined;
      /** How sure the decision model must be to run a shell command without asking. Defaults to 0.6. */
      execApprovalMinConfidence?: number | undefined;
      /** Set for a turn started from a channel message. */
      channelAdapter?: IChannelAdapter | undefined;
      /**
       * Main-thread capabilities. Called once per root resolve, so each call gets fresh instances.
       * A child thread passes `agent_info` and does not receive these. A subclass that replaces
       * `resolveAgentDefinition` without calling `super` does not mount them.
       */
      rootCapabilities?: (() => readonly AgentCapability[]) | undefined;
      /** Inputs for routing a thread to a model; undefined to not route. Needs `decisionModel`. */
      modelRouting: ModelRouterConfig | undefined;
      /** Forwarded to RemoteMCP / AgentThread (required by their constructors). */
      logger: Logger;
    },
  ) {
    if (deps.maxParallelSubAgents !== undefined) {
      this.maxParallelSubAgents = deps.maxParallelSubAgents;
    }
    const { decisionModel, modelRouting } = deps;
    if (modelRouting === undefined) {
      this.#routeModel = undefined;
    } else if (decisionModel === undefined) {
      throw new Error('modelRouting needs a decisionModel');
    } else {
      this.#routeModel = createModelRouter(
        { ...modelRouting, classifier: () => Promise.resolve(decisionModel) },
        deps.logger,
      );
    }
    this.autoModelRouterAvailable = this.#routeModel !== undefined;
  }

  get routingCandidateModels(): readonly string[] {
    return this.deps.modelRouting?.candidateModels ?? [];
  }

  get webSearchProvider(): IWebSearchProvider | undefined {
    return this.deps.webSearchProvider;
  }

  get artifactsProvider(): IArtifactsProvider | undefined {
    return this.deps.artifactsProvider;
  }

  get decisionModel(): DecisionModel | undefined {
    return this.deps.decisionModel;
  }

  get execApprovalMinConfidence(): number | undefined {
    return this.deps.execApprovalMinConfidence;
  }

  get channelAdapter(): IChannelAdapter | undefined {
    return this.deps.channelAdapter;
  }

  get logger(): Logger {
    return this.deps.logger;
  }

  /** Default: no-op tracing. Override to plug in a real tracer. */
  createTracing(): AgentTracing {
    return NOOP_AGENT_TRACING;
  }

  /** Named (ref) session agent → live registry lookup via deps.agent. */
  async resolveAgentSpec(input: { agent_id: string }): Promise<AgentSpec> {
    if (this.deps.agent === undefined) {
      // Host forgot to wire deps.agent — not "agent id missing from the registry"
      // (that failure belongs in the lookup callback, e.g. HTTP 422 on the server).
      throw new Error(
        `Named agent '${input.agent_id}' cannot be resolved: no agent lookup configured on the turn resolver`,
      );
    }
    return await this.deps.agent(input.agent_id);
  }

  /**
   * Default: creates a sandbox iff a provider is configured AND the spec wants
   * one; reattaches to the previous turn's VM via `existing.sandbox_id` when
   * present. Overrides that resolve their own sandbox must assign it so
   * close() can release it (or override close() too), and must arrange their own
   * cancellation stop - the abort listener only wraps the default path.
   */
  async resolveSandbox(input: {
    spec: AgentSpec;
    existing?: SandboxInfo | undefined;
    previousTurn?: TurnRecord<TTurnCustom> | undefined;
    signal: AbortSignal;
    tracing: AgentTracing;
  }): Promise<HarnessSandbox | undefined> {
    if (!this.deps.sandboxProvider || !specWantsSandbox(input.spec)) {
      return undefined;
    }
    const sandbox = await this.deps.sandboxProvider({
      spec: input.spec,
      existingSandboxId: input.existing?.sandbox_id,
      signal: input.signal,
      tracing: input.tracing,
    });
    this.#sandbox = sandbox;
    this.#signal = input.signal;
    this.#sandbox.seedApprovalPolicies(
      input.previousTurn?.snapshot.mcp_servers?.[SANDBOX_MCP_SERVER_ID]?.approval_policies,
    );
    // A cancel must stop the sandbox straight away: close() only runs once the run has drained,
    // and that drain is waiting on the exec the cancel is meant to kill.
    onSignalAbort(input.signal, () => {
      void this.stopSandbox();
    });
    return sandbox;
  }

  /**
   * Stops the sandbox VM, keeping its files for the next turn. Single-flight, so a cancel and the
   * end-of-turn stop share one backend call. Best-effort: failures are logged, never thrown.
   * Does nothing when the turn was handed on: offload goes to another replica that keeps using
   * this sandbox, and a turn frozen for the next one may already have reattached.
   */
  stopSandbox(): Promise<void> {
    const sandbox = this.#sandbox;
    const reason: unknown = this.#signal?.reason;
    if (sandbox === undefined || isTurnOffloadReason(reason) || reason === CancellationReason.CancelledForNextTurn) {
      return Promise.resolve();
    }
    this.#stopPromise ??= sandbox.stop().catch((error: unknown) => {
      this.deps.logger.warn('Could not stop the sandbox when the turn ended', {
        reportable_error: { error, level: 'warning' },
      });
    });
    return this.#stopPromise;
  }

  /**
   * Closes the sandbox HANDLE if one was resolved. This releases only this
   * process's connection (local bridge); the sandbox VM keeps running and the
   * next turn reattaches via `existing.sandbox_id`.
   *
   * Also closes each RemoteMCP. SSE keeps a GET open after the turn is done,
   * and dropping the object waits for that GET to time out. Model clients are
   * created per request on the process-wide model fetch pool, so this does not
   * close them.
   *
   * Subclasses that acquire additional resources MUST override, release
   * their own resources best-effort, and call `await super.close()`.
   * Idempotent; never throws.
   */
  async close(): Promise<void> {
    const sources = [...this.#sources.values()];
    this.#sources.clear();
    await Promise.all(
      sources.map(async sourcePromise => {
        const source = await sourcePromise.catch(() => undefined);
        if (source instanceof RemoteMCP) {
          await source.close().catch(() => undefined);
        }
      }),
    );
    const sandbox = this.#sandbox;
    this.#sandbox = undefined;
    await sandbox?.close().catch(() => {
      /* no-op */
    });
  }

  /**
   * Default: maps the spec directly to a definition — spec.mcp_servers carry
   * names only; deps.mcp resolves each name to a {@link McpConnection}, and the result
   * becomes a RemoteMCP source (deduped per turn via getOrCreateToolSource)
   * wrapped in a per-agent ToolSet view. Passes the previous turn's persisted
   * MCP session_id into RemoteMCP for cross-turn stateful resume.
   */
  async resolveAgentDefinition(input: {
    spec: AgentSpec;
    agent_info?: AgentInfo | undefined;
    previousTurn?: TurnRecord<TTurnCustom> | undefined;
    signal: AbortSignal;
    tracing: AgentTracing;
  }): Promise<ResolvedAgentDefinition> {
    const { spec, agent_info: agentInfo, previousTurn, signal, tracing } = input;
    const toolSets = await Promise.all(
      (spec.mcp_servers ?? []).map(async entry => {
        const source = await this.getOrCreateToolSource({
          id: entry.name,
          create: async () => {
            const connection = await this.deps.mcp(entry.name);
            if (connection === undefined) {
              throw new Error(`Unknown MCP server "${entry.name}" — not configured`);
            }
            return new RemoteMCP({
              id: entry.name,
              connection,
              sessionId: previousTurn?.snapshot.mcp_servers?.[entry.name]?.session_id,
              requestTimeoutMs: this.deps.mcpRequestTimeoutMs,
              connectTimeoutMs: this.deps.mcpConnectTimeoutMs,
              ...(this.deps.mcpMaxResponseBytes !== undefined
                ? { maxResponseBytes: this.deps.mcpMaxResponseBytes }
                : {}),
              logger: this.deps.logger,
              tracing,
              signal,
            });
          },
        });
        return new ToolSet({
          source,
          selectors: toSelectors(entry),
          preload: entry.preload,
          approvalPolicies: previousTurn?.snapshot.mcp_servers?.[entry.name]?.approval_policies,
        });
      }),
    );
    const trueforgeToolSet = await this.trueforgeToolSet({
      signal,
      tracing,
      approvalPolicies: previousTurn?.snapshot.mcp_servers?.[TRUEFORGE_MCP_ID]?.approval_policies,
    });
    const extraCapabilities = [
      ...(trueforgeToolSet === undefined ? [] : [{ systemToolSets: [trueforgeToolSet] }]),
      ...(agentInfo === undefined ? (this.deps.rootCapabilities?.() ?? []) : []),
    ];
    return {
      definition: {
        // Sub-agents receive the delegated task as a user message; their system
        // prompt is SUB_AGENT_IDENTITY (added by AgentThread), not user instructions.
        instruction: agentInfo ? undefined : spec.instructions,
        messages: agentInfo
          ? [{ role: 'user' as const, content: agentInfo.input }]
          : spec.messages?.map(m => ({ role: 'user' as const, content: m.content })),
        // Sub-agents should return free-form summaries to the parent, not the user-facing structured response.
        responseFormat: agentInfo ? undefined : spec.response_format,
        iterationLimit: spec.config.iteration_limit,
        toolSets,
      },
      ...(extraCapabilities.length === 0 ? {} : { extraCapabilities }),
    };
  }

  async resolveModel(input: {
    spec: AgentSpec;
    carriedModel: ModelSnapshot | undefined;
    routingInput: RouteInput | undefined;
  }): Promise<ModelResolution> {
    const { spec, carriedModel, routingInput } = input;
    const specModel = spec.model;
    // Only a call with something to route on asks the router.
    const routedModel = routingInput === undefined ? undefined : await this.route(routingInput);
    const chosenModel =
      routedModel === undefined
        ? this.select({ spec, carriedModel, routingInput })
        : { name: routedModel.model, effort: routedModel.effort };

    const resolvedModel = await this.getModel(chosenModel.name);
    // Spec params belong to the spec's own model. Any other model runs on its defaults.
    const keepSpecParams = !routedModel && specModel.type === 'fixed' && chosenModel.name === specModel.name;
    const baseParams = {
      ...resolvedModel.defaultModelParams,
      ...(keepSpecParams ? specModel.params : undefined),
    };
    // A named root is the only thread with neither a task to route nor a model passed in.
    const isNamedRoot = !routingInput && !carriedModel;
    return {
      model: {
        client: resolvedModel.modelClient,
        name: chosenModel.name,
        providerType: resolvedModel.providerType,
        properties: resolvedModel.modelProperties,
        params: applySavedEffort(baseParams, chosenModel.effort),
      },
      autoRouted: this.autoModelRouterAvailable && !isNamedRoot,
      decision: routedModel?.decision ?? null,
    };
  }

  /**
   * Asks the router to pick a model. Undefined when there is no router, or when a sub-agent's routing failed and it
   * keeps its carried model; a root's failure throws.
   */
  private async route(routingInput: RouteInput): Promise<RoutingResult | undefined> {
    if (this.#routeModel === undefined) {
      return undefined;
    }
    const { threadId } = routingInput;
    try {
      return await this.#routeModel(routingInput);
    } catch (error) {
      if (threadId === MAIN_THREAD_ID) {
        this.deps.logger.error('Auto routing did not pick a model for the root thread', {
          thread_id: threadId,
          reportable_error: { error, extra: { thread_id: threadId } },
        });
        throw new AgentHarnessError('auto_model_unavailable', 'Auto model selection could not choose a model');
      }
      this.deps.logger.warn('Sub-agent model routing failed; falling back to the root model', {
        thread_id: threadId,
        reportable_error: { error, extra: { thread_id: threadId }, level: 'warning' },
      });
      return undefined;
    }
  }

  /**
   * The model to run when nothing was routed: the carried one, else a fixed spec's own. An `undefined` effort leaves
   * the model's params as configured.
   */
  private select(input: {
    spec: AgentSpec;
    carriedModel: ModelSnapshot | undefined;
    routingInput: RouteInput | undefined;
  }): { name: string; effort: string | null | undefined } {
    const { spec, carriedModel, routingInput } = input;
    if (carriedModel !== undefined) {
      return carriedModel;
    }
    if (spec.model.type === 'fixed') {
      return { name: spec.model.name, effort: undefined };
    }
    // Neither happens in a healthy run: a resumed auto thread has a saved model, and a sub-agent has the root's.
    const threadId = routingInput?.threadId;
    const message =
      routingInput === undefined ? 'Auto thread resumed with no saved model' : 'Sub-agent has no model to fall back to';
    this.deps.logger.error(message, {
      thread_id: threadId,
      reportable_error: { error: new Error(message), extra: { thread_id: threadId } },
    });
    throw new AgentHarnessError('auto_model_unavailable', 'Auto model selection could not choose a model');
  }

  private async trueforgeToolSet(input: {
    signal: AbortSignal;
    tracing: AgentTracing;
    approvalPolicies: Record<string, ToolApprovalPolicy> | undefined;
  }): Promise<ToolSet | undefined> {
    const connection = await this.deps.mcp(TRUEFORGE_MCP_ID);
    if (connection === undefined) {
      return undefined;
    }
    const source = await this.getOrCreateToolSource({
      id: TRUEFORGE_MCP_ID,
      create: () =>
        Promise.resolve(
          new RemoteMCP({
            id: TRUEFORGE_MCP_ID,
            connection,
            requestTimeoutMs: this.deps.mcpRequestTimeoutMs,
            connectTimeoutMs: this.deps.mcpConnectTimeoutMs,
            ...(this.deps.mcpMaxResponseBytes !== undefined ? { maxResponseBytes: this.deps.mcpMaxResponseBytes } : {}),
            logger: this.deps.logger,
            tracing: input.tracing,
            signal: input.signal,
            isSystem: true,
          }),
        ),
    });
    return new ToolSet({
      source,
      selectors: TRUEFORGE_MCP_SELECTORS,
      preload: false,
      approvalPolicies: input.approvalPolicies,
    });
  }

  /**
   * Returns the tool source for `id`, creating it on first call — use from
   * resolveAgentDefinition overrides so agents sharing a server share one
   * connection. Single-flight by id: the promise is stored synchronously (no
   * await between get and set), so overlapping resolveAgentDefinition calls
   * can never double-create. Rejections stay cached: one attempt per turn.
   * Do not override.
   */
  protected getOrCreateToolSource(input: { id: string; create: () => Promise<ToolSource> }): Promise<ToolSource> {
    const cached = this.#sources.get(input.id);
    if (cached) {
      return cached;
    }
    const made = input.create();
    this.#sources.set(input.id, made);
    return made;
  }

  /**
   * Resolves `deps.llm` once per distinct model name for this turn — parent and
   * sub-agents with the same catalog model share one promise.
   */
  protected getModel(modelName: string): Promise<ResolvedModel> {
    const cached = this.#models.get(modelName);
    if (cached) {
      return cached;
    }
    const made = this.deps.llm(modelName);
    this.#models.set(modelName, made);
    return made;
  }
}
