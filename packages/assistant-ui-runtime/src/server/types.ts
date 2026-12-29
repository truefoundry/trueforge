/**
 * FE-owned AgentUIServer contract.
 *
 * Rule: only methods/fields the runtime or UI invokes.
 * Hosts extend via `T extends Base` for system-specific extras.
 * No dependency on trueforge-gateway-sdk.
 */

import type {
  ActionRequiredEvent,
  EVENT_TYPE,
  PersistedTurnEvent,
  SessionEventItem,
  TurnInboundEvent,
  TurnStreamData,
} from './events.js';

// ---------------------------------------------------------------------------
// Catalog — selector rows (SDK-minimal; host extends via generics)
// ---------------------------------------------------------------------------
export interface ProviderEntry {
  name: string;
  logo?: string;
}

/** A kind of task Auto routing matches a model to, simplest first. */
export type AutoRoutingCategory = 'basic' | 'standard' | 'advanced' | 'frontier';

/** Whether Auto may route to a model, and for which categories. */
export type ModelAutoRouting =
  | { supported: true; enabled: boolean; categories: AutoRoutingCategory[] }
  | { supported: false; unsupportedReason: string };

export interface ModelProperties {
  reasoningEfforts?: string[];
  contextLength?: number;
  maxOutputTokens?: number;
  /** Omitted when the host does not report Auto routing support. */
  autoRouting?: ModelAutoRouting;
}

/** Model selector row. Host extends for apiModel, modelId, etc. */
export interface ModelSelectorEntry<
  TProvider extends ProviderEntry = ProviderEntry,
  TProperties extends ModelProperties = ModelProperties,
> {
  name: string;
  id: string;
  provider: TProvider;
  properties: TProperties;
  /** Backend notice when reasoning effort or context length is not configured. */
  warning?: string;
}

/** Skill selector row. Host extends for fqn, preload, etc. */
export interface SkillSelectorEntry {
  id: string;
  name: string;
  description?: string;
}

/** MCP connector selector row. Host extends for type, enableTools, url, etc. */
export interface ConnectorSelectorEntry {
  id: string;
  name: string;
  description?: string;
  /** When true, the connector must be authenticated before use. Omitted when the host does not report auth. */
  requiresAuth?: boolean;
  /** When true, the connector is already authenticated. Omitted when the host does not report auth. */
  authenticated?: boolean;
}

/** Who created a resource. Optional on list DTOs when the host does not track creators. */
export interface Subject {
  subjectId: string;
  subjectType: string;
  subjectDisplayName: string;
}

/** Agent selector row. Host extends for metadata; `agentSpec` enables Edit. */
export interface AgentSelectorEntry {
  name: string;
  /** Stable id when distinct from display `name`. Falls back to `name` when omitted. */
  agentId?: string;
  /** Published-agent description; not part of the executable agent spec. */
  description?: string;
  /** Published agent spec — required for Edit; optional for Try-only hosts. */
  agentSpec?: AgentSpec;
  /** Creator when the host persists one; omit to hide Created-by UI. */
  createdBySubject?: Subject;
}

export interface SearchAgentSelectorParams {
  query?: string;
  limit?: number;
  pageToken?: string;
}

// ---------------------------------------------------------------------------
// Mounts — neutral SDK base (host extends with backend-specific fields)
// ---------------------------------------------------------------------------

/**
 * Mounts written to AgentSpec.skills[] / AgentSpec.mcpServers[].
 *
 * These are opaque to the runtime — it stores and forwards them but never reads
 * a field, and the backend owns the shape (the gateway identifies a skill by
 * `fqn`, with no `id` or `name` anywhere). So the base constrains only that a
 * mount is an object; hosts intersect their concrete mount type over it, as
 * `TfySkillMount` / `TfyMcpServerMount` do in the gateway adapter.
 *
 * Naming a field here would not just be unread, it would be wrong: a base with
 * required fields rejects the backend's own payloads, and one with only optional
 * fields is a weak type, which TypeScript rejects for a source that shares no
 * property with it — the gateway's registry skill shares none.
 */
export type SkillMount = object;

export type McpServerMount = object;

// ---------------------------------------------------------------------------
// AgentSpec — model / skills / mcpServers are type params; host widens the rest
// ---------------------------------------------------------------------------

export interface ModelParams {
  maxTokens?: number;
  reasoningEffort?: string;
  temperature?: number;
  topP?: number;
  topK?: number;
  parallelToolCalls?: boolean;
}

/** A single model, always used as given. */
export interface FixedModel {
  type: 'fixed';
  name: string;
  params?: ModelParams;
}

/** The server picks among `candidateModels` (account/model names) for each turn. */
export interface AutoModel {
  type: 'auto';
  candidateModels: string[];
}

export type Model = FixedModel | AutoModel;

export interface AgentCapabilityConfig {
  enabled?: boolean;
}

export interface AgentSandboxConfig extends AgentCapabilityConfig {
  fileDownloads?: boolean;
  /** Name of a configured sandbox environment. Wire JSON is `environment_name`. */
  environmentName?: string;
}

export interface AgentInputTokensCompactionTrigger {
  type: 'input_tokens';
  value: number;
}

export interface AgentCompactionConfig extends AgentCapabilityConfig {
  trigger?: AgentInputTokensCompactionTrigger;
}

export interface AgentContextManagementConfig {
  compaction?: AgentCompactionConfig;
  largeToolResponse?: AgentCapabilityConfig;
}

export interface AgentRuntimeConfig {
  iterationLimit?: number;
  sandbox?: AgentSandboxConfig;
  contextManagement?: AgentContextManagementConfig;
  generativeUi?: AgentCapabilityConfig;
  dynamicSubAgents?: AgentCapabilityConfig;
  askUserQuestions?: AgentCapabilityConfig;
  webSearch?: AgentCapabilityConfig;
  memory?: AgentCapabilityConfig;
  artifacts?: AgentCapabilityConfig;
}

export function readDraftTrueforgeEnabled(config: AgentRuntimeConfig | undefined): boolean | undefined {
  if (config === undefined) {
    return undefined;
  }
  const trueforge: unknown = Reflect.get(config, 'trueforge');
  if (typeof trueforge !== 'object' || trueforge === null) {
    return undefined;
  }
  const enabled: unknown = Reflect.get(trueforge, 'enabled');
  return typeof enabled === 'boolean' ? enabled : undefined;
}

/**
 * SDK-owned agent definition — fields the FE reads/writes.
 * Host widens `model` / `skills` / `mcpServers` / `config` via type params,
 * and adds extra fields via `TSpec extends AgentSpec<...>`.
 */
export interface AgentSpec<
  TModel extends Model = Model,
  TSkill extends SkillMount = SkillMount,
  TMcp extends McpServerMount = McpServerMount,
  TConfig extends AgentRuntimeConfig = AgentRuntimeConfig,
> {
  model: TModel;
  skills?: TSkill[];
  mcpServers?: TMcp[];
  config?: TConfig;
  instructions?: string;
  variables?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Session — plain DTO, generic in TSpec so host's spec type flows through
// ---------------------------------------------------------------------------

export interface SessionSubject {
  id: string;
  displayName: string;
}

export interface Session<TSpec extends AgentSpec = AgentSpec> {
  id: string;
  title?: string | null;
  agentName?: string | null;
  agentSpec?: TSpec;
  /** true → mutable builder + updateSession(spec) allowed. */
  isMutable: boolean;
  /** Creator of the session; the only subject allowed to manage its sharing. */
  createdBy?: SessionSubject;
  /** Rolled-up turns/duration/cost from the session detail API when the host provides it. */
  metrics?: SessionListMetrics;
  /** Slim snapshot of the session's last turn when the host provides it. */
  lastTurnDetails?: SessionLastTurnDetails | null;
  createdAt: string;
  updatedAt: string;
  /** Arbitrary caller key-value metadata strings. */
  metadata?: Record<string, string>;
}

export interface CreateSessionRequest<TSpec extends AgentSpec = AgentSpec> {
  agentName?: string;
  agentSpec?: TSpec;
  title?: string;
  /** Arbitrary caller key-value metadata strings. */
  metadata?: Record<string, string>;
}

export interface UpdateSessionRequest<TSpec extends AgentSpec = AgentSpec> {
  sessionId: string;
  agentSpec?: TSpec;
  title?: string;
}

// ---------------------------------------------------------------------------
// Pagination — flat token-based (no Page objects with methods)
// ---------------------------------------------------------------------------

export interface ListResult<T> {
  data: T[];
  nextPageToken?: string;
  previousPageToken?: string;
}

export type ListSessionsOrder = 'asc' | 'desc';

export interface PageParams {
  limit?: number;
  order?: ListSessionsOrder;
  pageToken?: string;
}

export interface ListSessionsParams extends PageParams {
  /** Host-owned agent identity filter. Omit for all sessions (current user). */
  agentId?: string;
  /**
   * When true, only sessions created by the authenticated subject.
   * Omit to include managed-agent visibility where the host supports it.
   */
  createdByMe?: boolean;
  /** Inclusive lower bound on session activity (ISO-8601). */
  startTimestamp?: string;
  /** Inclusive upper bound on session activity (ISO-8601). */
  endTimestamp?: string;
  /** Only sessions whose metadata contains every given pair. */
  metadata?: Record<string, string>;
}

export type PreviousTurnIdInput = string;

export const TURN_STATUS = {
  CANCELLED: 'cancelled',
  DONE: 'done',
  ERROR: 'error',
  PAUSED: 'paused',
  RUNNING: 'running',
} as const;

/** Known `TurnStateCancelled.reason` values; hosts may send others. */
export const TURN_CANCELLATION_REASON = {
  ABANDONED: 'abandoned',
  CANCELLED_FOR_NEXT_TURN: 'cancelled-for-next-turn',
  CLIENT_CANCELLED: 'client-cancelled',
  SERVER_EXECUTION_TIMEOUT: 'server-execution-timeout',
} as const;

/** Status of a turn, including `paused` (waiting on required actions). */
export type TurnStatus = (typeof TURN_STATUS)[keyof typeof TURN_STATUS];

/** Slim turn state on session list/detail payloads (`last_turn_details.state`). */
export interface SessionLastTurnState {
  status: TurnStatus;
}

/** The session's most recent turn; null until the first turn. */
export interface SessionLastTurnDetails {
  id: string;
  state: SessionLastTurnState;
}

export const APPROVAL_DECISION_STATUS = {
  ALLOW: 'allow',
  DENY: 'deny',
} as const;

export const TOOL_APPROVAL_POLICY_ACTION_TYPE = {
  ALLOW_SESSION: 'allow_session',
} as const;

// ---------------------------------------------------------------------------
// Turn input / state — what runtime sends and reads
// ---------------------------------------------------------------------------

export interface TextContent {
  type: 'text';
  text: string;
}
export interface FileContent {
  type: 'file';
  /** Missing on turns saved before stored files existed; those are always inline. */
  dataType?: 'raw_bytes' | undefined;
  name: string;
  data: string;
  /** Set by the server on returned turns; missing on older turns. */
  mimeType?: string | undefined;
  /** Decoded size. Missing in the same cases as `mimeType`. */
  sizeBytes?: number | undefined;
}
export interface ArtifactContent {
  type: 'artifact';
  name: string;
  artifactId: string;
}
/** A file kept in the object store; told apart from `FileContent` by `dataType`. */
export interface StoredFileContent {
  type: 'file';
  dataType: 'attachment_ref';
  attachmentId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}
/** Where to download a stored file; `id` is the `attachmentId` of its `StoredFileContent`. */
export interface SessionAttachment {
  id: string;
  /** Short-lived download URL. */
  signedUrl: string;
}

export type UserMessageContent = string | (TextContent | FileContent | StoredFileContent | ArtifactContent)[];

export interface UserMessage {
  type: typeof EVENT_TYPE.USER_MESSAGE;
  content: UserMessageContent;
}

export type ApprovalDecision =
  { status: typeof APPROVAL_DECISION_STATUS.ALLOW } | { status: typeof APPROVAL_DECISION_STATUS.DENY; reason?: string };

export interface UserToolApprovalInputEvent {
  type: typeof EVENT_TYPE.USER_TOOL_APPROVAL;
  threadId: string;
  toolCallId: string;
  approval: ApprovalDecision;
}

export interface UserToolResponseInputEvent {
  type: typeof EVENT_TYPE.USER_TOOL_RESPONSE;
  threadId: string;
  toolCallId: string;
  content: string;
}

export interface ToolApprovalPolicyAllowSession {
  type: typeof TOOL_APPROVAL_POLICY_ACTION_TYPE.ALLOW_SESSION;
  expireAt?: string;
}

export interface ToolApprovalPolicyItem {
  serverName: string;
  name: string;
  policy: ToolApprovalPolicyAllowSession;
}

export interface UserToolApprovalPolicyInputEvent {
  type: typeof EVENT_TYPE.USER_TOOL_APPROVAL_POLICY;
  policies: ToolApprovalPolicyItem[];
}

/**
 * Reports that the browser-side MCP authorization flow completed. The server
 * remains authoritative: execution continues only after it emits `turn.update`
 * with `status: "running"`.
 */
export interface UserMcpAuthContinueInputEvent {
  type: typeof EVENT_TYPE.USER_MCP_AUTH_CONTINUE;
}

export type TurnInboundEventItem =
  | UserToolApprovalInputEvent
  | UserToolApprovalPolicyInputEvent
  | UserToolResponseInputEvent
  | UserMcpAuthContinueInputEvent;

/** Includes legacy continuation inputs so previously persisted turns remain readable. */
export type TurnInputItem =
  UserMessage | UserToolApprovalInputEvent | UserToolResponseInputEvent | UserMcpAuthContinueInputEvent;

export interface TurnStateRunning {
  status: typeof TURN_STATUS.RUNNING;
}

export interface TurnStatePaused {
  status: typeof TURN_STATUS.PAUSED;
}

/**
 * Aggregated token metrics on a finished turn (`turn.done.state.metrics`).
 * Host maps wire snake_case (`total_input_tokens`, …) → camelCase here.
 */
export interface TurnDoneMetrics {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  totalReasoningTokens: number;
  /** Estimated total cost in USD for this turn when the host reports it. */
  totalCostInUsd?: number;
}

export interface TurnStateDone {
  status: typeof TURN_STATUS.DONE;
  output?: unknown;
  requiredActions?: ActionRequiredEvent[];
  completedAt: string;
  /** Present when the host reports per-turn token totals. */
  metrics?: TurnDoneMetrics;
}

export interface TurnStateCancelled {
  status: typeof TURN_STATUS.CANCELLED;
  reason: string;
  completedAt: string;
  /** Present when the host reports per-turn token totals before cancel. */
  metrics?: TurnDoneMetrics;
}

export interface TurnStateError {
  status: typeof TURN_STATUS.ERROR;
  message: string;
  completedAt: string;
  /** Present when the host reports per-turn token totals before error. */
  metrics?: TurnDoneMetrics;
}

export type TurnState = TurnStateRunning | TurnStatePaused | TurnStateDone | TurnStateCancelled | TurnStateError;
/** A turn that is still active: running, or paused until the user responds. */
export type NonTerminalTurnState = TurnStateRunning | TurnStatePaused;
export type TerminalTurnState = TurnStateDone | TurnStateCancelled | TurnStateError;

/** Plain turn DTO — no methods. */
export interface Turn {
  id: string;
  sessionId: string;
  previousTurnId?: string | null;
  input?: TurnInputItem[];
  state: TurnState;
  createdAt: string;
}

export interface CreateTurnRequest {
  sessionId: string;
  input: UserMessage[];
  previousTurnId?: PreviousTurnIdInput;
  abortSignal?: AbortSignal;
  headers?: Record<string, string>;
}

export interface SendTurnEventsRequest {
  sessionId: string;
  turnId: string;
  events: TurnInboundEventItem[];
  abortSignal?: AbortSignal;
}

export interface SubscribeToTurnRequest {
  sessionId: string;
  turnId: string;
  afterSequenceNumber?: number;
  /** Inclusive cursor. Replay starts at this event. */
  fromEventId?: string;
  /** Exclusive cursor. Replay starts after the last entry with this event id. */
  afterEventId?: string;
  abortSignal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// Server ports — flat methods, no session-with-methods objects
// ---------------------------------------------------------------------------

/**
 * Chat / session port — the runtime calls these.
 *
 * All session ops are flat (sessionId param). No gateway client dependency.
 * `createTrueForgeServer` is one possible implementation (TFY adapter).
 *
 * A logical turn may span multiple SSE segments. Sending an inbound event does
 * not resume it directly; the server decides when all required actions are
 * satisfied and announces the transition through `turn.update`.
 */
export interface AgentChatServer<
  TSpec extends AgentSpec = AgentSpec,
  TSession extends Session<TSpec> = Session<TSpec>,
  TCreate extends CreateSessionRequest<TSpec> = CreateSessionRequest<TSpec>,
  TList extends ListSessionsParams = ListSessionsParams,
  TUpdate extends UpdateSessionRequest<TSpec> = UpdateSessionRequest<TSpec>,
  TTurn extends Turn = Turn,
> {
  createSession(req: TCreate): Promise<TSession>;
  listSessions(req?: TList): Promise<ListResult<TSession>>;
  getSession(req: { sessionId: string }): Promise<TSession>;
  updateSession(req: TUpdate): Promise<TSession>;

  createTurn(req: CreateTurnRequest): AsyncIterable<TurnStreamData>;

  sendTurnEvents(req: SendTurnEventsRequest): Promise<TurnInboundEvent[]>;

  cancelSession(req: { sessionId: string }): Promise<void>;
  deleteSession?(req: { sessionId: string }): Promise<void>;
  /**
   * When present, thread-list `rename` persists via this method.
   * Omitted: rename is a no-op (TrueForge Gateway does not persist titles).
   */
  renameSession?(req: { sessionId: string; title: string }): Promise<void>;

  listTurns(req: {
    sessionId: string;
    limit?: number;
    pageToken?: string;
    order?: ListSessionsOrder;
  }): Promise<ListResult<TTurn>>;
  getTurn(req: { sessionId: string; turnId: string }): Promise<TTurn>;
  /** Download URLs for the requested stored files. When omitted, stored images show as file chips. */
  listAttachments?(req: { sessionId: string; attachmentIds: string[] }): Promise<SessionAttachment[]>;
  listEvents(req: {
    sessionId: string;
    pageToken?: string;
    lastTurnId?: string;
  }): Promise<ListResult<SessionEventItem>>;

  /** Optional per-turn event listing (hydrate in-flight turn content). */
  listTurnEvents?(req: {
    sessionId: string;
    turnId: string;
    pageToken?: string;
    order?: ListSessionsOrder;
  }): Promise<ListResult<PersistedTurnEvent>>;

  /**
   * Optional reconnect path. When omitted, a running turn still loads as
   * history but this client cannot stream live updates (`resumeUnavailable`).
   */
  subscribeToTurn?(req: SubscribeToTurnRequest): AsyncIterable<TurnStreamData>;

  /**
   * Reads a file the agent wrote inside its sandbox. Hosts whose download route is scoped to a
   * turn resolve the sandbox from `turnId` and ignore `sandboxId`; hosts addressing sandboxes
   * directly use `sandboxId` when the runtime was able to recover it (optional after resume when
   * `sandbox.created` is outside the loaded history window).
   */
  downloadSandboxFile?(req: {
    sessionId: string;
    turnId: string;
    /** Present when a `sandbox.created` event was observed in session history or the live stream. */
    sandboxId?: string;
    path: string;
  }): Promise<Blob>;
}

/** Request body for `AgentBuilderServer.saveAgent`. */
export interface SaveAgentRequest<TSpec extends AgentSpec = AgentSpec> {
  agentName: string;
  /** Published-agent description; hosts may require it when creating an agent. */
  description?: string;
  agentSpec: TSpec;
  intent: 'create' | 'update';
  /** Current mutable session to update atomically with the named agent. */
  sessionId?: string;
}

export interface SaveAgentResult {
  /** Immutable id allocated by the host registry. */
  agentId?: string;
  /** Version id allocated by the host registry for this save. */
  versionId?: string;
  /** Timestamp returned when the active mutable session was updated. */
  sessionUpdatedAt?: string;
}

/** MCP tool row used by the per-agent connector tool selector. */
export interface McpToolSelection {
  id: string;
  name: string;
  description?: string;
}

/** One settings section. `manageProviders` is false when the platform owns the providers. */
export interface SettingsCapabilitySection {
  enabled: boolean;
  manageProviders: boolean;
}

/** Settings sections the caller may open. A host may report only the ones it has. */
export interface SettingsCapability {
  modelProviders?: SettingsCapabilitySection;
  mcpServers?: SettingsCapabilitySection;
  skills?: SettingsCapabilitySection;
  sandboxProviders?: SettingsCapabilitySection;
  webSearch?: SettingsCapabilitySection;
  memoryProviders?: SettingsCapabilitySection;
  autoModelRouting?: SettingsCapabilitySection;
  decisionModels?: SettingsCapabilitySection;
}

/**
 * Builder feature flags — atoms gate sandbox / skill / settings surfaces on these.
 */
export interface AgentBuilderCapabilitiesResponse {
  data: {
    sandbox: {
      enabled: boolean;
      /** Gates Environments chrome + environment pickers. Absent → treat as disabled. */
      environments?: { enabled: boolean };
    };
    skill: { enabled: boolean; reason?: string };
    settings?: SettingsCapability;
    webSearch?: { enabled: boolean; reason?: string };
    /** Absent when the host does not offer memory, which hides memory settings; `reason` explains a locked toggle. */
    memory?: { enabled: boolean; reason?: string };
    /**
     * `not_supported` when the host does not set up auto model routing, which hides Auto and its settings switch.
     * `disabled` shows Auto as unselectable with `reason`; `enabled` when the tenant allows it and the user has the
     * models it picks from.
     */
    autoModelRouting: { status: 'not_supported' | 'disabled' | 'enabled'; reason?: string };
    /**
     * `not_supported` when the `ARTIFACTS` feature flag is off or unset, which hides Artifacts chrome.
     * `disabled` when the feature flag is on but Artifacts cannot run (e.g. no sandbox), with `reason`;
     * `enabled` when the feature flag is on and a sandbox is available.
     */
    artifacts?: { status: 'not_supported' | 'disabled' | 'enabled'; reason?: string };
    /** Gates agent channel chrome. Absent → treat as disabled. */
    channels?: { enabled: boolean };
    /** Finest supported sharing scope; `subject` allows invite-by-user as well as tenant-wide sharing. */
    sessionSharing: { granularity: 'tenant' | 'subject' };
  };
}

/**
 * Builder catalog + persist port — atoms call these.
 * Passed separately from the runtime's chat server.
 */
export interface AgentBuilderServer<
  TSpec extends AgentSpec = AgentSpec,
  TModel extends ModelSelectorEntry = ModelSelectorEntry,
  TSkill extends SkillSelectorEntry = SkillSelectorEntry,
  TMcp extends ConnectorSelectorEntry = ConnectorSelectorEntry,
  TAgent extends AgentSelectorEntry = AgentSelectorEntry,
  TSave = SaveAgentResult,
  TCapabilities extends AgentBuilderCapabilitiesResponse = AgentBuilderCapabilitiesResponse,
  TMcpTool extends McpToolSelection = McpToolSelection,
> {
  getCapabilities(): Promise<TCapabilities>;
  getModels(): Promise<TModel[]>;
  getSkills(): Promise<TSkill[]>;
  getMcp(): Promise<TMcp[]>;
  getMcpConnector?(req: { connectorId: string }): Promise<TMcp>;
  getMcpTools?(req: { connectorId: string }): Promise<TMcpTool[]>;
  searchAgents(req?: SearchAgentSelectorParams): Promise<ListResult<TAgent>>;
  saveAgent(req: SaveAgentRequest<TSpec>): Promise<TSave>;
  deleteAgent?(req: { agentName: string }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Catalog management — FE-minimal settings DTOs (host extends via generics)
// ---------------------------------------------------------------------------

/**
 * Provider type id. Reserved literal: `"custom"` for user-defined providers;
 * any other string is a builtin (e.g. `"openai"`, `"anthropic"`).
 *
 * Note: `string | "custom"` is useless in TypeScript (`"custom"` ⊆ `string`),
 * so this stays `string` and `"custom"` is a documented convention.
 */
export type ProviderType = string;

/**
 * Model row — form "Model ID" + "Display name".
 * Host extends for properties, etc.
 */
export interface ModelEntry {
  id: string;
  name: string;
  /** False when the platform no longer offers a selected model; omitted when the host does not report it. */
  available?: boolean;
  /** Limits and Auto routing support; lets a settings list show them without the resolved model listing. */
  properties?: Omit<ModelProperties, 'autoRouting'> & {
    /** Omitted when the host does not report it. `enabled` is absent on catalog rows, which are not configured yet. */
    autoRouting?:
      | { supported: true; enabled?: boolean; categories: AutoRoutingCategory[] }
      | { supported: false; unsupportedReason: string };
  };
}

/**
 * Write config for create/update (custom form + catalog "Save key").
 * Host extends. `baseUrl` present iff `type === "custom"`.
 */
export interface ModelProviderConfigBase<TModel extends ModelEntry = ModelEntry> {
  type: ProviderType;
  name: string;
  /** Present iff `type === "custom"`. */
  baseUrl?: string;
  apiKey: string;
  models: TModel[];
}

/**
 * Configured provider card (list/read). No raw `apiKey`.
 * Host extends for apiKeySet, timestamps, etc.
 */
export interface ModelProviderBase<TModel extends ModelEntry = ModelEntry> {
  id: string;
  type: ProviderType;
  name: string;
  /** Present iff `type === "custom"`. */
  baseUrl?: string;
  models: TModel[];
}

/**
 * Discovery-only catalog provider (AVAILABLE list).
 * `type` must not be `"custom"` — custom providers use the custom form.
 * Host extends for richer model rows.
 */
export interface ModelProviderCatalogEntry<TModel extends ModelEntry = ModelEntry> {
  type: ProviderType;
  name: string;
  models: TModel[];
  supportedReasoningEfforts?: string[];
  logo?: string;
}

/** Create — no `id`; server assigns it. Catalog path = entry + apiKey. */
export type CreateModelProviderRequest<TModel extends ModelEntry = ModelEntry> = ModelProviderConfigBase<TModel>;

/** Update — `id` required. */
export type UpdateModelProviderRequest<TModel extends ModelEntry = ModelEntry> = ModelProviderConfigBase<TModel> & {
  id: string;
};

export interface ModelCatalogServer<
  TModel extends ModelEntry = ModelEntry,
  TProvider extends ModelProviderBase<TModel> = ModelProviderBase<TModel>,
  TCatalogProvider extends ModelProviderCatalogEntry<TModel> = ModelProviderCatalogEntry<TModel>,
  TCreate extends CreateModelProviderRequest<TModel> = CreateModelProviderRequest<TModel>,
  TUpdate extends UpdateModelProviderRequest<TModel> = UpdateModelProviderRequest<TModel>,
> {
  getModelProviderCatalog(): Promise<TCatalogProvider[]>;
  listModelProviders(): Promise<TProvider[]>;
  createModelProvider(req: TCreate): Promise<TProvider>;
  /** Full replace update keyed by provider `id`. */
  updateModelProvider(req: TUpdate): Promise<TProvider>;
  /** Saves the complete provider list in one call, all or nothing; stored providers left out are removed. */
  replaceModelProviders?(req: { providers: TCreate[] }): Promise<TProvider[]>;
  deleteModelProvider?(req: { id: string }): Promise<void>;
  /** Removes one model; `modelName` is the entry's `name`. Removing the last model removes the provider. */
  deleteModel?(req: { providerId: string; modelName: string }): Promise<void>;
}

/** Tool row on a connector detail. Host extends for schemas, etc. */
export interface ToolBase {
  id: string;
  name: string;
  description: string;
}

/** Strict auth type id. Hosts widen branches via intersection + re-union. */
export type ConnectorAuthType = 'dcr' | 'header' | 'none';

// Write (create/update) — export branches so hosts can intersect extras
export interface ConnectorAuthOAuth {
  type: 'dcr';
  authUrl?: string;
}
export interface ConnectorAuthApiKey {
  type: 'header';
  apiKey?: string;
  headerName?: string;
}
export interface ConnectorAuthNone {
  type: 'none';
}
export type ConnectorAuth = ConnectorAuthOAuth | ConnectorAuthApiKey | ConnectorAuthNone;

// Public (list/detail) — no secrets
export interface ConnectorAuthPublicOAuth {
  type: 'dcr';
  authUrl?: string;
}
export interface ConnectorAuthPublicApiKey {
  type: 'header';
  headerName?: string;
}
export interface ConnectorAuthPublicNone {
  type: 'none';
}
export type ConnectorAuthPublic = ConnectorAuthPublicOAuth | ConnectorAuthPublicApiKey | ConnectorAuthPublicNone;

/**
 * MCP / connector create-edit config. Host extends for extra fields, etc.
 */
export interface ConnectorConfigBase<TAuth extends ConnectorAuth = ConnectorAuth> {
  name: string;
  description: string;
  url: string;
  auth: TAuth;
}

/**
 * Connected connector row (settings/connectors). No raw `apiKey` or tools.
 * Tools are fetched separately with `getToolsByConnectorId`.
 * Host extends.
 */
export interface ConnectorBase<TAuth extends ConnectorAuthPublic = ConnectorAuthPublic> {
  id: string;
  name: string;
  description: string;
  url: string;
  auth: TAuth;
  /** When true, UI should not show Disconnect. */
  requiresAuth: boolean;
  authenticated: boolean;
}

/** Discovery catalog entry for "+ Add MCP server". Host extends. */
export interface ConnectorCatalogEntry<TAuth extends ConnectorAuthPublic = ConnectorAuthPublic> {
  id: string;
  name: string;
  description?: string;
  url: string;
  auth: TAuth;
  logo?: string;
}

/** Create connector — no `id`; server assigns it. Host extends. */
export type CreateConnectorRequest<TAuth extends ConnectorAuth = ConnectorAuth> = ConnectorConfigBase<TAuth>;

/** Update connector — `id` required. Host extends. */
export type UpdateConnectorRequest<TAuth extends ConnectorAuth = ConnectorAuth> = ConnectorConfigBase<TAuth> & {
  id: string;
};

export interface AuthenticateConnectorRequest {
  id: string;
  /** OAuth callback page owned by the host application. */
  returnTo?: string;
}

export interface ConnectorAuthenticationResult<TConnector extends ConnectorBase = ConnectorBase> {
  connector?: TConnector;
  status?: string;
  authorization_endpoint?: string | undefined;
}

export interface ConnectorCatalogServer<
  TTool extends ToolBase = ToolBase,
  TAuthWrite extends ConnectorAuth = ConnectorAuth,
  TAuthPublic extends ConnectorAuthPublic = ConnectorAuthPublic,
  TConnector extends ConnectorBase<TAuthPublic> = ConnectorBase<TAuthPublic>,
  TCatalogEntry extends ConnectorCatalogEntry<TAuthPublic> = ConnectorCatalogEntry<TAuthPublic>,
  TCreate extends CreateConnectorRequest<TAuthWrite> = CreateConnectorRequest<TAuthWrite>,
  TUpdate extends UpdateConnectorRequest<TAuthWrite> = UpdateConnectorRequest<TAuthWrite>,
> {
  getConnectorCatalog(): Promise<TCatalogEntry[]>;
  getConnector(req: { id: string }): Promise<TConnector>;
  listConnectors(req?: { query?: string }): Promise<TConnector[]>;
  getToolsByConnectorId(req: { id: string }): Promise<TTool[]>;
  createConnector(req: TCreate): Promise<TConnector>;
  /** Full replace update keyed by connector `id`. */
  updateConnector(req: TUpdate): Promise<TConnector>;
  /**
   * Start connector auth (e.g. OAuth).
   * May return a connector (already authenticated / with `auth.authUrl`) or a
   * result carrying `authorization_endpoint` for the popup flow.
   */
  authenticateConnector(
    req: AuthenticateConnectorRequest,
  ): Promise<TConnector | ConnectorAuthenticationResult<TConnector>>;
  /** Clear connector auth. */
  disconnectConnector(req: { id: string }): Promise<TConnector>;
  deleteConnector?(req: { id: string }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Skills catalog — FE-minimal settings DTOs (host extends via generics)
// ---------------------------------------------------------------------------

/** Skill row shown in settings/skills (list + delete). Host extends for fqn, etc. */
export interface SkillBase {
  id: string;
  name: string;
  description: string;
}

export interface RegistrySkill extends SkillBase {
  /** `SkillCatalogEntry.id` this skill was created from. */
  catalogId: string;
}

export type GithubSkill = SkillBase;

export type DefinedSkill = RegistrySkill | GithubSkill;

/** Git source fields shared by catalog entries and create requests. */
export interface SkillConfigBase {
  name: string;
  description: string;
  repoURL: string;
  path: string;
  ref: string;
}

export interface SkillCatalogEntry extends SkillConfigBase {
  id: string;
}

/** Create-skill base. Hosts may intersect extra fields and re-union. */
export type CreateSkillRequestBase = SkillConfigBase;

export interface SelectRegistrySkillRequest extends CreateSkillRequestBase {
  /** `SkillCatalogEntry.id`, persisted so the created skill links back to it. */
  catalogId: string;
}

export type ImportGithubSkillRequest = CreateSkillRequestBase;

export type CreateSkillRequest = SelectRegistrySkillRequest | ImportGithubSkillRequest;

export interface SkillCatalogServer<
  TSkill extends SkillBase = SkillBase,
  TCatalogEntry extends SkillCatalogEntry = SkillCatalogEntry,
  TCreate extends CreateSkillRequest = CreateSkillRequest,
> {
  getSkillCatalog(): Promise<TCatalogEntry[]>;
  listSkills(req?: { query?: string }): Promise<TSkill[]>;
  createSkill(req: TCreate): Promise<TSkill>;
  deleteSkill?(req: { id: string }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Sandbox providers catalog — public rows omit credentials; writes accept them
// ---------------------------------------------------------------------------

/** Discovery catalog row. Hosts extend for provider-specific defaults. */
export interface SandboxCatalogEntry {
  id: string;
  name: string;
  type: string;
}

/**
 * Connected sandbox provider row (settings/sandboxes). No raw `apiKey`.
 * Hosts extend for provider-specific settings shown on update forms.
 */
export interface SandboxBase {
  id: string;
  name: string;
  catalogId: string;
  isConnected: boolean;
}

export interface CreateSandboxRequest {
  /** `SandboxCatalogEntry.id` used to create this sandbox provider. */
  catalogId: string;
  name: string;
  type: string;
  apiKey: string;
}

export interface UpdateSandboxRequest {
  id: string;
  /** Omit to keep the existing key; send a value to rotate. */
  apiKey?: string;
}

/** Host-facing aliases (trueforge-ui public names). */
export type SandboxProviderCatalogEntry = SandboxCatalogEntry;
export type SandboxProviderBase = SandboxBase;
export type CreateSandboxProviderRequest = CreateSandboxRequest;
export type UpdateSandboxProviderRequest = UpdateSandboxRequest;

export interface SandboxCatalogServer<
  TProvider extends SandboxBase = SandboxBase,
  TCatalogEntry extends SandboxCatalogEntry = SandboxCatalogEntry,
  TCreate extends CreateSandboxRequest = CreateSandboxRequest,
  TUpdate extends UpdateSandboxRequest = UpdateSandboxRequest,
> {
  getSandboxProviderCatalog(): Promise<TCatalogEntry[]>;
  listSandboxProviders(req?: { query?: string }): Promise<TProvider[]>;
  createSandboxProvider(req: TCreate): Promise<TProvider>;
  updateSandboxProvider(req: TUpdate): Promise<TProvider>;
  deleteSandboxProvider?(req: { id: string }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Web-search providers catalog — public rows omit credentials; writes accept them
// ---------------------------------------------------------------------------

export interface WebSearchCatalogEntry {
  id: string;
  name: string;
  type: string;
}

/**
 * Connected web-search provider row (settings/web-search). No raw `apiKey`.
 */
export interface WebSearchBase {
  id: string;
  name: string;
  catalogId: string;
  isConnected: boolean;
}

export interface CreateWebSearchRequest {
  /** `WebSearchCatalogEntry.id` used to create this web-search provider. */
  catalogId: string;
  name: string;
  type: string;
  apiKey: string;
}

export interface UpdateWebSearchRequest {
  id: string;
  /** Omit to keep the existing key; send a value to set/rotate. */
  apiKey?: string;
}

/** Host-facing aliases (trueforge-ui public names). */
export type WebSearchProviderCatalogEntry = WebSearchCatalogEntry;
export type WebSearchProviderBase = WebSearchBase;
export type CreateWebSearchProviderRequest = CreateWebSearchRequest;
export type UpdateWebSearchProviderRequest = UpdateWebSearchRequest;

export interface WebSearchCatalogServer<
  TProvider extends WebSearchBase = WebSearchBase,
  TCatalogEntry extends WebSearchCatalogEntry = WebSearchCatalogEntry,
  TCreate extends CreateWebSearchRequest = CreateWebSearchRequest,
  TUpdate extends UpdateWebSearchRequest = UpdateWebSearchRequest,
> {
  getWebSearchProviderCatalog(): Promise<TCatalogEntry[]>;
  listWebSearchProviders(req?: { query?: string }): Promise<TProvider[]>;
  createWebSearchProvider(req: TCreate): Promise<TProvider>;
  updateWebSearchProvider(req: TUpdate): Promise<TProvider>;
}

// ---------------------------------------------------------------------------
// Memory providers catalog — public rows omit credentials; writes accept them
// ---------------------------------------------------------------------------

export interface MemoryProviderCatalogEntry {
  id: string;
  name: string;
  type: string;
}

/** Connected memory provider row (settings/memory). No raw `apiKey`. */
export interface MemoryProviderBase {
  id: string;
  name: string;
  catalogId: string;
  isConnected: boolean;
  serverUrl?: string;
}

export interface CreateMemoryProviderRequest {
  /** `MemoryProviderCatalogEntry.id` used to create this memory provider. */
  catalogId: string;
  name: string;
  type: string;
  apiKey: string;
  /** Omit for the provider's hosted default. */
  serverUrl?: string;
}

export interface UpdateMemoryProviderRequest {
  id: string;
  /** Omit to keep the existing key; send a value to set/rotate. */
  apiKey?: string;
  /** Omit for the provider's hosted default. */
  serverUrl?: string;
}

export interface MemoryCatalogServer<
  TProvider extends MemoryProviderBase = MemoryProviderBase,
  TCatalogEntry extends MemoryProviderCatalogEntry = MemoryProviderCatalogEntry,
  TCreate extends CreateMemoryProviderRequest = CreateMemoryProviderRequest,
  TUpdate extends UpdateMemoryProviderRequest = UpdateMemoryProviderRequest,
> {
  getMemoryProviderCatalog(): Promise<TCatalogEntry[]>;
  listMemoryProviders(): Promise<TProvider[]>;
  createMemoryProvider(req: TCreate): Promise<TProvider>;
  updateMemoryProvider(req: TUpdate): Promise<TProvider>;
}

// ---------------------------------------------------------------------------
// Decision model — classifies tasks for Auto; public rows omit the key
// ---------------------------------------------------------------------------

/** `custom` is any OpenAI-compatible Decisions API endpoint. */
export type DecisionModelType = 'openai' | 'custom';

/** A well-known type with its preset models, or the `custom` sentinel (no presets) for a user-supplied endpoint. */
export interface DecisionModelCatalogEntry {
  type: DecisionModelType;
  name: string;
  models: { modelId: string }[];
  logo?: string;
}

/** A configured decision model. No raw `apiKey`. */
export interface DecisionModelBase {
  /** Unique within the tenant; the identity used to edit, make default, and delete. */
  name: string;
  type: DecisionModelType;
  modelId: string;
  baseUrl?: string;
  /** Auto routes with the default decision model; at most one per tenant. */
  isDefault: boolean;
}

export interface CreateDecisionModelRequest {
  name: string;
  type: DecisionModelType;
  modelId: string;
  /** Required for `custom`; for `openai`, omit to use OpenAI's endpoint. */
  baseUrl?: string;
  apiKey: string;
}

/** Full replace keyed by `name`. */
export interface UpdateDecisionModelRequest {
  name: string;
  type: DecisionModelType;
  modelId: string;
  baseUrl?: string;
  /** Omit to keep the existing key; send a value to set/rotate. */
  apiKey?: string;
}

export interface DecisionModelCatalogServer {
  getDecisionModelCatalog(): Promise<DecisionModelCatalogEntry[]>;
  listDecisionModels(): Promise<DecisionModelBase[]>;
  createDecisionModel(req: CreateDecisionModelRequest): Promise<DecisionModelBase>;
  updateDecisionModel(req: UpdateDecisionModelRequest): Promise<DecisionModelBase>;
  /** Moves the tenant's default to this decision model. */
  setDefaultDecisionModel(req: { name: string }): Promise<DecisionModelBase>;
  /** The default decision model cannot be deleted; another must become the default first. */
  deleteDecisionModel(req: { name: string }): Promise<void>;
}

/** Host-facing selector / compose aliases (trueforge-ui public names). */
export type ModelSelection = ModelSelectorEntry;
export type AgentSkill = SkillSelectorEntry;
export type ConnectorState = ConnectorSelectorEntry;
export type AgentLibraryEntry = AgentSelectorEntry;
export type SearchAgentsParams = SearchAgentSelectorParams;

/**
 * Settings management aggregate — modelCatalog + connectorCatalog + optional
 * skill, sandbox, and web-search catalogs.
 * Hosts may pass the whole object to an app shell, or a focused sub-port to a page.
 */
export interface CatalogServer<
  TModelCatalog extends ModelCatalogServer = ModelCatalogServer,
  TConnectorCatalog extends ConnectorCatalogServer = ConnectorCatalogServer,
  TSkillCatalog extends SkillCatalogServer = SkillCatalogServer,
  TSandboxCatalog extends SandboxCatalogServer = SandboxCatalogServer,
  TWebSearchCatalog extends WebSearchCatalogServer = WebSearchCatalogServer,
  TMemoryCatalog extends MemoryCatalogServer = MemoryCatalogServer,
  TDecisionModelCatalog extends DecisionModelCatalogServer = DecisionModelCatalogServer,
> {
  modelCatalog: TModelCatalog;
  connectorCatalog: TConnectorCatalog;
  /** Optional — omit when the host has no skills settings surface. */
  skillCatalog?: TSkillCatalog;
  /** Optional — omit when the host has no sandboxes settings surface. */
  sandboxCatalog?: TSandboxCatalog;
  /** Optional — omit when the host has no web-search settings surface. */
  webSearchCatalog?: TWebSearchCatalog;
  /** Optional — omit when the host has no memory provider settings surface. */
  memoryCatalog?: TMemoryCatalog;
  /** Optional — omit when the host has no decision model settings surface. */
  decisionModelCatalog?: TDecisionModelCatalog;
}

/** One tenant-wide switch. */
export interface TenantConfigurationSwitch {
  enabled: boolean;
}

/** Auto mode's switch plus the models an admin lets it pick from. */
export interface TenantAutoModelRouting extends TenantConfigurationSwitch {
  /** Full model names (account/model) Auto may pick from. Empty until models are chosen. */
  candidateModels: string[];
}

/** Tenant-wide feature switches an admin controls, independent of any provider catalog. */
export interface TenantConfiguration {
  webSearch: TenantConfigurationSwitch;
  memory: TenantConfigurationSwitch;
  autoModelRouting: TenantAutoModelRouting;
}

export interface UpdateTenantConfigurationRequest {
  /** Omit a switch to leave it as stored. */
  webSearch?: TenantConfigurationSwitch;
  memory?: TenantConfigurationSwitch;
  /** Fields left out keep their stored value. */
  autoModelRouting?: { enabled?: boolean; candidateModels?: string[] };
}

/**
 * Read and change the tenant switches. Kept apart from the provider catalogs
 * because a deployment may let an admin flip a switch while the platform owns
 * the providers behind it.
 */
export interface ConfigurationServer<TConfiguration extends TenantConfiguration = TenantConfiguration> {
  getConfiguration(): Promise<TConfiguration>;
  updateConfiguration(req: UpdateTenantConfigurationRequest): Promise<TConfiguration>;
}

// ---------------------------------------------------------------------------
// AgentSessions — optional agent-detail shell (Overview + sessions under agent)
// ---------------------------------------------------------------------------

/**
 * Published agent identity + spec for the agent-detail Overview (read-only).
 * Host widens `TSpec` (and may extend this DTO) for mounts / config / extras.
 */
export interface AgentDetail<TSpec extends AgentSpec = AgentSpec> {
  agentId: string;
  /** Display name (e.g. "release-notes-writer"). */
  name: string;
  /** Published-agent description; not part of the executable agent spec. */
  description?: string;
  agentSpec: TSpec;
}

/** Stream vs non-stream bodies for one language on the Use In Code tab. */
export interface CodeSnippetSampleCode {
  stream: string;
  nonStream: string;
}

/**
 * One language row for Use In Code.
 * Host maps wire `sample_code` / `non_stream` → camelCase here.
 */
export interface CodeSnippet<TSample extends CodeSnippetSampleCode = CodeSnippetSampleCode> {
  /** Sidebar label (e.g. "TypeScript"). */
  labelName: string;
  /** Highlighter / tab id (e.g. "typescript"). */
  language: string;
  icon?: string;
  sampleCode: TSample;
}

/**
 * Aggregated session metrics for the sessions list sidebar.
 * Host maps wire snake_case (`total_turns`, `total_cost_in_usd`, …) → camelCase.
 */
export interface SessionListMetrics {
  totalTurns: number;
  totalCostInUsd?: number;
  totalDurationMs: number;
}

/**
 * One row in the Agent Sessions list (left pane).
 *
 * Binding: `agentName` → named / immutable agent; `agentSpec` → mutable / draft.
 * Host may send one, both, or neither depending on how the session was created.
 */
export interface SessionListEntry<TSpec extends AgentSpec = AgentSpec> {
  id: string;
  title?: string | null;
  createdAt: string;
  updatedAt: string;
  lastActivityAt: string;
  metrics: SessionListMetrics;
  /** Slim snapshot of the session's last turn; null until the first turn. */
  lastTurnDetails?: SessionLastTurnDetails | null;
  /** Present when bound to a published (immutable) agent. */
  agentName?: string | null;
  /** Present when bound to a mutable / draft agent spec. */
  agentSpec?: TSpec;
  /** Session creator; omitted when the host does not track creators. */
  createdBySubject?: Subject;
  /** Arbitrary caller key-value metadata strings. */
  metadata?: Record<string, string>;
}

/** Params for `AgentSessionsServer.listSessionEvents` (session event timeline). */
export interface ListSessionEventsParams extends Pick<PageParams, 'pageToken'> {
  sessionId: string;
}

/**
 * Optional plug-in for agent-detail UI: Overview, Use In Code, sessions list,
 * and per-session event timeline. Omit `sessions` on `AgentUIServerPort` when
 * the host has no agent-detail surface.
 *
 * Read-only — create/update/delete stay on `AgentChatServer` / `AgentBuilderServer`.
 */
export interface AgentSessionsServer<
  TSpec extends AgentSpec = AgentSpec,
  TDetail extends AgentDetail<TSpec> = AgentDetail<TSpec>,
  TSnippet extends CodeSnippet = CodeSnippet,
  TListEntry extends SessionListEntry<TSpec> = SessionListEntry<TSpec>,
  TList extends ListSessionsParams = ListSessionsParams,
> {
  /** Fetch published agent details by id for the Overview tab. */
  getAgent(req: { agentId: string }): Promise<TDetail>;
  /** Fetch Use In Code snippets for the agent (one row per language). */
  getCodeSnippets(req: { agentId: string }): Promise<TSnippet[]>;
  /**
   * List sessions visible to the current user. Pass `agentId` to scope to one
   * agent; `createdByMe: true` for only sessions they created. Use
   * `startTimestamp` / `endTimestamp` for date filters.
   */
  listSessions(req?: TList): Promise<ListResult<TListEntry>>;
  /**
   * Fetch the session event timeline (right pane). Paginate with `pageToken`
   * until exhausted; rebuild turns from `turn.created` / `turn.done` +
   * nested `TurnEvent`s. Per-turn token metrics live on `turn.done.state.metrics`.
   */
  listSessionEvents(req: ListSessionEventsParams): Promise<ListResult<SessionEventItem>>;
}

// ---------------------------------------------------------------------------
// Schedules — optional schedules listing + CRUD + manual runs (host extends)
// ---------------------------------------------------------------------------

export type ScheduleStatus = 'active' | 'paused';

export type ScheduleRunStatus = 'scheduled' | 'triggered' | 'failed';

export interface Schedule {
  id: string;
  name: string;
  /** Stable agent id (`AgentSelectorEntry.agentId`). */
  agentId: string;
  /** Display name; omit when the host only has `agentId`. */
  agentName?: string;
  task: string;
  cron: string;
  timezone: string;
  status: ScheduleStatus;
  lastRunAt: string | null;
  /** Creator when the host persists one; omit to hide Created-by UI. */
  createdBySubject?: Subject;
}

/** Flat schedule-run DTO (ISO-8601 timestamps; host maps from wire Dates). */
export interface ScheduleRun {
  id: string;
  scheduleId: string;
  name: string;
  scheduledFor: string;
  status: ScheduleRunStatus;
  /** Failure reason supplied by the scheduler, when available. */
  reason?: string | null;
  triggeredAt: string | null;
  triggeredBy: string;
  /** Session started by this run; null until one is linked. */
  sessionId?: string | null;
}

export interface ListSchedulesParams extends Pick<PageParams, 'limit' | 'pageToken'> {
  agentId?: string;
  /** Multi-agent filter; combined with `agentId` when both are set. */
  agentIds?: string[];
}

export interface CreateScheduleRequest {
  agentId: string;
  name: string;
  task: string;
  cron: string;
  timezone?: string;
  status?: ScheduleStatus;
}

/** `agentId` is not on the base update body; hosts that allow rebinding can extend `TUpdate`. */
export interface UpdateScheduleRequest {
  id: string;
  name: string;
  task: string;
  cron: string;
  timezone?: string;
  status?: ScheduleStatus;
}

export interface CreateScheduleRunRequest {
  scheduleId: string;
}

export interface ScheduleServer<
  TSchedule extends Schedule = Schedule,
  TCreate extends CreateScheduleRequest = CreateScheduleRequest,
  TUpdate extends UpdateScheduleRequest = UpdateScheduleRequest,
  TRun extends ScheduleRun = ScheduleRun,
> {
  listSchedules(req?: ListSchedulesParams): Promise<ListResult<TSchedule>>;
  getSchedule(req: { id: string }): Promise<TSchedule>;
  createSchedule(req: TCreate): Promise<TSchedule>;
  updateSchedule(req: TUpdate): Promise<TSchedule>;
  deleteSchedule(req: { id: string }): Promise<void>;
  listScheduleRuns(req: { scheduleId: string }): Promise<TRun[]>;
  createScheduleRun(req: CreateScheduleRunRequest): Promise<TRun>;
}

// ---------------------------------------------------------------------------
// Channels — optional Slack (and later) channel CRUD for connecting apps to agents
// ---------------------------------------------------------------------------

export type ChannelType = 'slack';

/** Discriminator for the Slack channel manifest. */
export const SLACK_CHANNEL_TYPE = 'slack' satisfies ChannelType;

export type ChannelStatus = 'active' | 'paused';

/**
 * Slack channel credentials.
 * Reads redact `signingSecret` / `botToken`; PUT with a redacted value keeps the stored secret.
 */
export interface SlackChannelManifest {
  type: 'slack';
  appId: string;
  teamId: string;
  signingSecret: string;
  botToken: string;
  /** After a mention, keep answering that thread without another mention. Defaults to true. */
  continuesConversation?: boolean;
  /** Subscribe to responses on threads the agent started. Defaults to false. */
  selfSubscribe?: boolean;
}

/** Wire manifest for `/api/v1/channels`; only Slack today. */
export type ChannelManifest = SlackChannelManifest;

export interface Channel {
  id: string;
  /** Stable agent id (`AgentSelectorEntry.agentId`). */
  agentId: string;
  /** Display name; omit when the host only has `agentId`. */
  agentName?: string;
  status: ChannelStatus;
  manifest: ChannelManifest;
  /** Creator when the host persists one; omit to hide Created-by UI. */
  createdBySubject?: Subject;
  /** ISO-8601 create time. */
  createdAt: string;
  /** ISO-8601 last update time. */
  updatedAt: string;
}

export interface ListChannelsParams extends Pick<PageParams, 'limit' | 'pageToken'> {
  /** Agents whose channels to list (`AgentSelectorEntry.agentId`). Required; there is no unscoped list. */
  agentIds: string[];
}

export interface CreateChannelRequest {
  agentId: string;
  manifest: ChannelManifest;
  /** Defaults to `active` on create when the host omits it. */
  status?: ChannelStatus;
}

/** The agent is fixed at create; status and the manifest are replaced. */
export interface UpdateChannelRequest {
  id: string;
  manifest: ChannelManifest;
  status: ChannelStatus;
}

export interface ChannelServer<
  TChannel extends Channel = Channel,
  TCreate extends CreateChannelRequest = CreateChannelRequest,
  TUpdate extends UpdateChannelRequest = UpdateChannelRequest,
> {
  listChannels(req: ListChannelsParams): Promise<ListResult<TChannel>>;
  getChannel(req: { id: string }): Promise<TChannel>;
  createChannel(req: TCreate): Promise<TChannel>;
  updateChannel(req: TUpdate): Promise<TChannel>;
  deleteChannel(req: { id: string }): Promise<void>;
  /** Slack Events Request URL. Omit to hide the copy row in the channel form. */
  slackWebhookUrl?: string;
}

// ---------------------------------------------------------------------------
// Sandbox environments — optional Environments page CRUD
// ---------------------------------------------------------------------------

export type SandboxEnvironmentStatus = 'pending' | 'ready' | 'failed';

export interface SandboxEnvironmentResources {
  cpu: number;
  memory: number;
  disk: number;
}

export interface SandboxEnvironmentSecret {
  env: string;
  value: string;
  hosts: string[];
}

export interface SandboxEnvironmentNetworking {
  networkBlockAll?: boolean;
  domainAllowList?: string;
  secrets?: SandboxEnvironmentSecret[];
}

export interface SandboxEnvironmentImage {
  type: 'build';
  buildScript?: string;
}

export interface SandboxEnvironmentManifest {
  name: string;
  description?: string;
  image?: SandboxEnvironmentImage;
  resources?: SandboxEnvironmentResources;
  environmentVariables?: Record<string, string>;
  networking?: SandboxEnvironmentNetworking;
}

export interface SandboxEnvironment {
  id: string;
  name: string;
  description: string;
  /** Whether new chats and agents may select this environment. */
  enabled: boolean;
  /** Whether chats and agents that name no environment get this one. */
  isDefault: boolean;
  status: SandboxEnvironmentStatus;
  statusReason: string | null;
  manifest: SandboxEnvironmentManifest;
  createdBySubject: Subject;
  createdAt: string;
  updatedAt: string;
}

export type ListSandboxEnvironmentsParams = Pick<PageParams, 'limit' | 'pageToken'>;

export interface SandboxEnvironmentServer<TEnvironment extends SandboxEnvironment = SandboxEnvironment> {
  listEnvironments(req?: ListSandboxEnvironmentsParams): Promise<ListResult<TEnvironment>>;
  getEnvironment(req: { name: string }): Promise<TEnvironment>;
  /** Create only — fails if `manifest.name` is already taken. */
  createEnvironment(req: { manifest: SandboxEnvironmentManifest }): Promise<TEnvironment>;
  createOrUpdateEnvironment(req: { manifest: SandboxEnvironmentManifest }): Promise<TEnvironment>;
  setEnvironmentEnabled(req: { name: string; enabled: boolean }): Promise<TEnvironment>;
  setDefaultEnvironment(req: { name: string }): Promise<TEnvironment>;
  deleteEnvironment(req: { name: string }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Artifacts — versioned, shareable outputs that outlive the session sandbox
// ---------------------------------------------------------------------------

export interface Artifact {
  /** Stable identifier used in URLs. Must not contain `-`. */
  id: string;
  name: string;
  createdBySubject: Subject;
  createdAt: string;
  updatedAt: string;
  /** Describes the latest version; list and session list responses carry it too. */
  filesMetadata: {
    /** True when the latest version is a folder; a single top-level file is false. */
    isDir: boolean;
    /** Total size in bytes of the latest version's files. */
    sizeBytes: number;
    /** File to render first, relative to the artifact files. */
    entryPoint: string;
  };
}

/** One entry of a folder artifact's latest version; listings are one level deep. */
export interface ArtifactFile {
  /** Path relative to the artifact files; folders end with `/`. */
  path: string;
  isDir: boolean;
  /** Size in bytes; null for folders. */
  size: number | null;
  /** ISO-8601 modification time; null for folders. */
  lastModified: string | null;
}

export interface ListArtifactsParams extends Pick<PageParams, 'limit' | 'pageToken'> {
  /** Case-insensitive substring match on name. */
  name?: string;
}

export interface ArtifactServer<TArtifact extends Artifact = Artifact> {
  /** Artifacts the caller can read, most recently updated first. */
  listArtifacts(req?: ListArtifactsParams): Promise<ListResult<TArtifact>>;
  /** Artifacts with a version created in the session, most recently updated first. Not paginated. */
  listSessionArtifacts(req: { sessionId: string }): Promise<TArtifact[]>;
  getArtifact(req: { id: string }): Promise<Artifact>;
  /** One folder level of the latest version; `path` is a folder relative to the artifact files, default the top level. */
  listArtifactFiles(req: { id: string; path?: string }): Promise<ArtifactFile[]>;
  updateArtifact(req: { id: string; name: string }): Promise<TArtifact>;
  /** Removes the artifact with its versions and files; needs MANAGE access. */
  deleteArtifact(req: { id: string }): Promise<void>;
  /** Reads the latest version. Without `path`, reads the file of a single-file artifact; a folder needs a `path`. */
  readArtifactFile(req: { id: string; path?: string }): Promise<Blob>;
}

// ---------------------------------------------------------------------------
// Permissions — optional resource mutation grants
// ---------------------------------------------------------------------------

export type PermissionResourceType = 'agent' | 'schedule' | 'session' | 'tenant' | 'sandbox_environment' | 'artifact';

export type ResourcePermission = 'READ' | 'WRITE' | 'USE' | 'MANAGE' | 'DELETE' | 'CREATE';

export interface ListPermissionsRequest {
  resourceType: PermissionResourceType;
  resourceIds: string[];
}

export interface ListPermissionsResponse {
  data: {
    type: PermissionResourceType;
    permissions: Record<string, ResourcePermission[]>;
  };
}

export interface PermissionsServer<
  TRequest extends ListPermissionsRequest = ListPermissionsRequest,
  TResponse extends ListPermissionsResponse = ListPermissionsResponse,
> {
  listPermissions(req: TRequest): Promise<TResponse>;
}

// ---------------------------------------------------------------------------
// Session access — share a session with subjects
// ---------------------------------------------------------------------------

export type SessionAccessSubjectType = 'user' | 'tenant';

export interface SessionAccessSubject {
  subjectType: SessionAccessSubjectType;
  subjectId: string;
}

export interface SessionAccessGrant extends SessionAccessSubject {
  /** Null for tenant grants or when the directory cannot resolve the user. */
  displayName: string | null;
  email: string | null;
  createdAt: string;
}

export interface DirectoryUser {
  id: string;
  displayName: string;
  email: string | null;
}

/** Only the session creator may call these; others are rejected with a permission error. */
export interface SessionAccessServer {
  listAccess(req: { sessionId: string }): Promise<SessionAccessGrant[]>;
  grantAccess(req: { sessionId: string; subjects: SessionAccessSubject[] }): Promise<SessionAccessGrant[]>;
  revokeAccess(req: { sessionId: string } & SessionAccessSubject): Promise<void>;
  /** Directory search for the invite input. Resolves empty when the host has no user directory. */
  searchUsers(req: { query?: string; limit?: number; pageToken?: string }): Promise<ListResult<DirectoryUser>>;
}

// ---------------------------------------------------------------------------
// Artifact access — share an artifact with subjects and per-subject roles
// ---------------------------------------------------------------------------

export type ArtifactAccessRole = 'artifact-viewer' | 'artifact-editor' | 'artifact-manager';

export type ArtifactAccessSubjectType = 'user' | 'team' | 'virtual_account' | 'tenant';

export interface ArtifactAccessSubject {
  subjectType: ArtifactAccessSubjectType;
  subjectId: string;
  role: ArtifactAccessRole;
}

export interface ArtifactAccessGrant extends ArtifactAccessSubject {
  /** Null for tenant grants. Teams and virtual accounts carry the name the server resolved. */
  displayName: string | null;
  /** Only users have an email. */
  email: string | null;
  createdAt: string;
}

/**
 * Artifact sharing via `/api/v1/role-assignments`.
 * List needs artifact READ; update needs MANAGE. Role changes must revoke then grant.
 */
export interface ArtifactAccessServer {
  listAccess(req: { artifactId: string; limit?: number; pageToken?: string }): Promise<ListResult<ArtifactAccessGrant>>;
  updateAccess(req: {
    artifactId: string;
    grant?: ArtifactAccessSubject[];
    revoke?: { subjectId: string }[];
  }): Promise<void>;
  /** Directory search for the invite input. Resolves empty when the host has no user directory. */
  searchUsers(req: { query?: string; limit?: number; pageToken?: string }): Promise<ListResult<DirectoryUser>>;
}

// ---------------------------------------------------------------------------
// AgentMetrics — optional aggregate metrics + time-series charts
// ---------------------------------------------------------------------------

export type AgentMetricChartType = 'line';

export interface AgentMetricChartDefinition {
  name: string;
  displayName: string;
  description: string;
  chartType: AgentMetricChartType;
}

export interface AgentMetricMeter {
  name: string;
  /** Across every session on the agent; null when the caller may not see other users' sessions. */
  aggregateValue: number | null;
  /** Across the sessions the caller created. */
  createdByMeAggregateValue: number;
  description: string;
  unit: string;
}

export interface AgentMetricPoint {
  timestamp: string;
  value: number;
}

export interface AgentMetricGraphLine<TPoint extends AgentMetricPoint = AgentMetricPoint> {
  name: string;
  values: TPoint[];
}

export interface AgentMetricGraph<TLine extends AgentMetricGraphLine = AgentMetricGraphLine> {
  name: string;
  displayName: string;
  description: string;
  unit: string;
  chartType: AgentMetricChartType;
  graphLines: TLine[];
}

export interface AgentMetricChartData<TGraph extends AgentMetricGraph = AgentMetricGraph> {
  step: string;
  graphs: TGraph[];
}

export interface AgentMetricRangeRequest {
  agentId: string;
  startTimestamp: string;
  endTimestamp: string;
}

export interface AgentMetricChartDataRequest extends AgentMetricRangeRequest {
  chartName: string;
}

export interface AgentMetricsServer<
  TChart extends AgentMetricChartDefinition = AgentMetricChartDefinition,
  TMeter extends AgentMetricMeter = AgentMetricMeter,
  TChartData extends AgentMetricChartData = AgentMetricChartData,
  TRangeRequest extends AgentMetricRangeRequest = AgentMetricRangeRequest,
  TChartDataRequest extends AgentMetricChartDataRequest = AgentMetricChartDataRequest,
> {
  getCharts(): Promise<TChart[]>;
  getMeters(req: TRangeRequest): Promise<TMeter[]>;
  getChartData(req: TChartDataRequest): Promise<TChartData>;
}

/**
 * Composed host port: chat + builder + optional settings catalog + optional
 * agent-detail / sessions shell + optional schedules surface + optional metrics.
 *
 * `catalog` is optional — if the host passes it, settings UI can call
 * `useCatalogServer()` / show modelCatalog, connectorCatalog, and skillCatalog;
 * if omitted, those surfaces stay hidden.
 *
 * `sessions` is optional — if the host passes it, agent-detail UI can call
 * `useAgentSessionsServer()` / Overview + sessions under an agent; if omitted,
 * that surface stays hidden.
 *
 * `schedules` is optional — if the host passes it, schedules UI can call
 * `useScheduleServer()` / list and manage schedules; if omitted, that surface
 * stays hidden.
 *
 * `channels` is optional — if the host passes it, channels UI can call
 * `useChannelServer()` / connect Slack (and later) apps to agents; if omitted,
 * that surface stays hidden.
 *
 * `sandboxEnvironments` is optional — if the host passes it, Environments UI
 * can call `useSandboxEnvironmentServer()`; if omitted, that surface stays hidden.
 *
 * `artifacts` is optional — if the host passes it, the Artifacts page can call
 * `useArtifactServer()`; if omitted, that surface stays hidden.
 *
 * `metrics` is optional — if the host passes it, agent-detail UI can render
 * aggregate meter cards and time-series charts.
 *
 * trueforge-ui re-exports this as `AgentUIServer`.
 */
export type AgentUIServerPort<
  TChat extends AgentChatServer = AgentChatServer,
  TBuilder extends AgentBuilderServer = AgentBuilderServer,
  TCatalog extends CatalogServer = CatalogServer,
  TSessions extends AgentSessionsServer = AgentSessionsServer,
  TSchedules extends ScheduleServer = ScheduleServer,
  TChannels extends ChannelServer = ChannelServer,
  TSandboxEnvironments extends SandboxEnvironmentServer = SandboxEnvironmentServer,
  TMetrics extends AgentMetricsServer = AgentMetricsServer,
  TPermissions extends PermissionsServer = PermissionsServer,
  TSessionAccess extends SessionAccessServer = SessionAccessServer,
  TArtifactAccess extends ArtifactAccessServer = ArtifactAccessServer,
  TConfiguration extends ConfigurationServer = ConfigurationServer,
  TArtifacts extends ArtifactServer = ArtifactServer,
> = TChat &
  TBuilder & {
    catalog?: TCatalog;
    /** Optional tenant-switch port; omit to hide the tenant controls in settings. */
    configuration?: TConfiguration;
    sessions?: TSessions;
    schedules?: TSchedules;
    channels?: TChannels;
    sandboxEnvironments?: TSandboxEnvironments;
    artifacts?: TArtifacts;
    metrics?: TMetrics;
    permissions?: TPermissions;
    /** Optional session sharing port; omit to hide the invite and collaborator UI. */
    sessionAccess?: TSessionAccess;
    /** Optional artifact sharing port; omit to hide invite and collaborator UI. */
    artifactAccess?: TArtifactAccess;
    /** Authenticated caller identity. Used for tenant-scoped share copy. */
    getMe?: () => Promise<{ tenantId: string }>;
  };

/** Host-facing alias used by trueforge-ui. */
export type AgentUIServer = AgentUIServerPort;
