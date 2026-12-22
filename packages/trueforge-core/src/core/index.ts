/**
 * Public agent execution harness.
 * Intentional consumer-facing exports only (production API).
 */

// Runtime
export {
  AUTO_MODEL,
  MAX_AUTO_CANDIDATE_MODELS,
  MIN_AUTO_CANDIDATE_MODELS,
  ModelDefinitionSchema,
  ModelParamsSchema,
  ModelSchema,
  modelNames,
  parseModelFqn,
} from './llm/model';
export type { AutoModel, FixedModel, Model, ModelDefinition, ModelParams } from './llm/model';
export type { AgentDefinition } from './runtime/AgentDefinition';
export { modelSnapshotFromAgent } from './runtime/AgentModel';
export type { AgentModel } from './runtime/AgentModel';
export { AgentThread } from './runtime/AgentThread';
export { ModelSnapshotSchema } from './runtime/AgentThread.types';
export type {
  AgentInfo,
  AgentParent,
  AgentSendInput,
  AgentThreadAppendContext,
  AgentThreadCreateSubAgent,
  AgentThreadEvent,
  AgentThreadExecutionEvent,
  AgentThreadExecutionResult,
  ModelSnapshot,
  SubAgentCompletion,
} from './runtime/AgentThread.types';
export { AgentThreadOrchestrator, DEFAULT_MAX_PARALLEL_SUB_AGENTS } from './runtime/AgentThreadOrchestrator';
export type { CreateDynamicSubAgentThread } from './runtime/CreateDynamicSubAgentThread';
export { isAgentUserMessage, isEmptyMessageContent } from './runtime/UserInputMessage';
export type { UserContentPart, UserMessage } from './runtime/UserInputMessage';

// Capability contracts
export type { AgentCapability, CapabilityState, JsonValue } from './capabilities/AgentCapability';
export type {
  AgentContextProcessorOutput,
  AgentThreadContext,
  AgentThreadExecutionContext,
  PostToolCallAgentContextProcessor,
  PreLLMEphemeralAgentContextProcessor,
} from './capabilities/AgentContextProcessor';

// Built-in factories
export { ASK_USER_QUESTION_TOOL_NAME, askUserQuestion } from './capabilities/builtins/AskUserQuestion';
export {
  DEFAULT_CONTEXT_COMPACTION_THRESHOLD_TOKENS,
  contextCompaction,
} from './capabilities/builtins/ContextCompaction';
export { currentDateTime } from './capabilities/builtins/CurrentDateTime';
export { SUB_AGENT_IDENTITY, dynamicSubAgents } from './capabilities/builtins/DynamicSubAgents';
export {
  DEFAULT_INDIVIDUAL_TOOL_TOKEN_THRESHOLD,
  DEFAULT_PREVIEW_NUMBER_OF_CHARACTERS,
  DEFAULT_TOTAL_TOOL_TOKEN_THRESHOLD,
  largeToolResponse,
} from './capabilities/builtins/LargeToolResponse';
export {
  MEMORY_ADD_TOOL_NAME,
  MEMORY_INSTRUCTION_TAG,
  MEMORY_SEARCH_TOOL_NAME,
  MEMORY_SERVER_ID,
  buildMemoryInstruction,
  memory,
} from './capabilities/builtins/Memory';
export { openUI } from './capabilities/builtins/OpenUI';
export {
  WEB_FETCH_TOOL_NAME,
  WEB_SEARCH_REMINDER_TAG,
  WEB_SEARCH_SERVER_ID,
  WEB_SEARCH_TOOL_NAME,
  buildWebSearchInstruction,
  webSearch,
} from './capabilities/builtins/WebSearch';

// MCP contracts
export type { ApprovalDecision } from './events/schema';
export { ClientSideTool } from './mcp/ClientSideTool';
export { isAuthRequired, toolResultResponse } from './mcp/IMCPServer';
export type {
  AgentToolSchema,
  AuthRequiredResponse,
  CallToolResponse,
  IToolSet,
  ListToolsResponse,
  MCPAuthRequired,
  ToolSource,
} from './mcp/IMCPServer';
export { LocalToolMCP, defineTool } from './mcp/LocalToolMCP';
export type { ToolDefinition } from './mcp/LocalToolMCP';

// Remote MCP server, split into a shared, tool-policy-free connection (`RemoteMCP`) and a per-agent
// policy wrapper (`ToolSet`). `RemoteMCP` connects itself from an `McpConnection`; networking helpers
// live in the harness-internal `remoteMcpClient` module.
export { RemoteMCP } from './mcp/RemoteMCP';
export type { McpConnection, RemoteMcpHeaders, ResolveHeadersResult } from './mcp/RemoteMCP';
export { DEFAULT_MAX_MCP_RESPONSE_BYTES } from './mcp/remoteMcpClient';
export type { RemoteMcpConnection, RemoteMcpFetch, RemoteMcpTransportType } from './mcp/remoteMcpClient';
export type { ToolSelectorConfig } from './mcp/ToolSelectorPolicy';
export {
  DEFAULT_DISABLE_TOOLS,
  DEFAULT_ENABLE_TOOLS,
  DEFAULT_PRELOAD_TOOLS,
  DEFAULT_REQUIRE_APPROVAL_FOR_TOOLS,
  REQUIRE_APPROVAL_TOOLS_SELECTOR_TAGS,
  TOOLS_SELECTOR_TAGS,
} from './mcp/toolSelectors';
export { ToolSet } from './mcp/ToolSet';

// LLM contracts
export type { ILLM, LLMCreateParams, LLMCreateParamsStreaming } from './llm/ILLM';
export type { AgentMetadata, LLMRequestOptions, ModelUsageReason } from './llm/requestOptions';
export { ResponseFormatSchema, toOpenAIResponseFormat } from './llm/responseFormat';
export type { ResponseFormat } from './llm/responseFormat';
export { SUPPORTED_REASONING_EFFORTS, VERCEL_AI_PROVIDER_NAMES, VercelAILLM } from './llm/VercelAILLM';
export type {
  ReasoningEffort,
  VercelAILLMConfig,
  VercelAIProviderConfig,
  VercelAIProviderName,
} from './llm/VercelAILLM';

// Decision model contracts
export type { Decision, DecisionModel, DecisionModelCreateParams, IDecisionModel } from './decision/IDecisionModel';
export { OpenAIDecisionModel } from './decision/OpenAIDecisionModel';
export { DecisionModelChoiceProbabilitySchema, DecisionModelChoiceSchema } from './llm/openaiSchemas';
export type { DecisionModelChoice, DecisionModelChoiceProbability } from './llm/openaiSchemas';

// Model routing
export {
  DEFAULT_MOVE_DOWN_CONFIDENCE,
  DEFAULT_ROUTING_QUESTION,
  ROOT_ROUTING_CATEGORIES,
  type RoutingCategory,
  type RoutingQuestion,
} from './modelRouting/question';
export {
  createModelRouter,
  selectModel,
  type ModelRouterDeps,
  type RoutableModel,
  type RouteInput,
  type RoutingResult,
} from './modelRouting/router';

// Event contracts
export {
  ActionRequiredEventSchema,
  CompactionTriggerSchema,
  EventIdSchema,
  EventType,
  MCPAuthRequiredEventSchema,
  MCPInitializeEventSchema,
  ModelMessageDeltaEventSchema,
  ModelMessageEventSchema,
  SandboxCreatedEventSchema,
  StoredFileContentPartSchema,
  ThreadContextCompactionFinishedEventSchema,
  ThreadContextCompactionStartedEventSchema,
  ThreadCreatedEventSchema,
  ThreadDoneEventSchema,
  ThreadSwitchModelEventSchema,
  ToolApprovalRequiredEventSchema,
  ToolResponseEventSchema,
  ToolResponseRequiredEventSchema,
  UserContentPartSchema,
  UserMCPAuthContinueEventSchema,
  UserMessageSchema,
  UserToolApprovalEventSchema,
  UserToolApprovalPolicyEventSchema,
  UserToolResponseEventSchema,
  newEventId,
} from './events/schema';
export type {
  AgentOutputEvent,
  CompactionTrigger,
  FileContentPart,
  MCPAuthRequiredEvent,
  MCPServerAuthInfo,
  MCPServerInitInfo,
  StoredFileContentPart,
  ThreadContextCompactionFinishedEvent,
  ThreadContextCompactionStartedEvent,
  ThreadDoneEvent,
  ThreadOverwriteContextEvent,
  ToolApprovalPolicy,
} from './events/schema';
export { CompletionUsageSchema } from './llm/LLMTypes';
export type { CompletionUsage } from './llm/LLMTypes';
export { InternalEventType } from './runtime/AgentThread.types';
export type { ContextMessage } from './runtime/AgentThread.types';
export { AgentThreadMetricsSchema } from './runtime/metrics';
export type { AgentThreadMetrics } from './runtime/metrics';

// Tracing
export type {
  AgentExecutionTrace,
  AgentLocalToolTrace,
  AgentRemoteMcpToolTrace,
  AgentTracing,
} from './tracing/AgentTracing';

export {
  configureOperationMetrics,
  elapsedSeconds,
  getOperationMetrics,
  httpStatusClass,
  observeMcpOperation,
} from './observability/operationMetrics';
export type {
  HarnessLimit,
  LlmFinishReason,
  LlmProviderType,
  LlmRequestOutcome,
  LlmStreamErrorKind,
  McpDisconnectVia,
  McpMethod,
  McpOperationOutcome,
  McpServerClass,
  OperationMetrics,
  OutboundHttpModule,
  OutboundHttpOutcome,
  OutboundHttpRetryReason,
  OutboundHttpRetryStatus,
  OutboundHttpStatusClass,
  ParallelWebOperation,
  ParallelWebOutcome,
  PostgresQueryOutcome,
  ServiceFoundryOperation,
  ServiceFoundryOutcome,
  ToolCallOutcome,
  ToolCallServerClass,
  TurnPersistPhase,
  TurnSsePath,
  TurnTerminalStatus,
  TurnTimeoutPhase,
} from './observability/operationMetrics';

// Errors / utils
export { AgentHarnessError, McpConnectionError, McpDcrConfigurationError } from './errors';
export { REDIS_KEY_NAMESPACE, redisKey } from './redisKeys';
export { describeUnknownError, extractErrorLogFields, isReportableError } from './util/errorLogFields';
export {
  DEFAULT_MCP_HTTP_BODY_TIMEOUT_MS,
  DEFAULT_MCP_HTTP_CONNECT_TIMEOUT_MS,
  DEFAULT_MCP_HTTP_HEADERS_TIMEOUT_MS,
  DEFAULT_MCP_HTTP_MAX_RETRIES,
  DEFAULT_MODEL_HTTP_BODY_TIMEOUT_MS,
  DEFAULT_MODEL_HTTP_CONNECT_TIMEOUT_MS,
  DEFAULT_MODEL_HTTP_HEADERS_TIMEOUT_MS,
  DEFAULT_MODEL_HTTP_MAX_RETRIES,
  DEFAULT_OUTBOUND_HTTP_BODY_TIMEOUT_MS,
  DEFAULT_OUTBOUND_HTTP_CONNECT_TIMEOUT_MS,
  DEFAULT_OUTBOUND_HTTP_HEADERS_TIMEOUT_MS,
  DEFAULT_OUTBOUND_HTTP_MAX_RETRIES,
  configureOutboundFetches,
  defaultMcpOutboundFetchOptions,
  defaultModelOutboundFetchOptions,
  defaultOutboundFetchOptions,
  mcpSsrfFetch,
  modelSsrfFetch,
  ssrfFetch,
} from './util/outboundFetch';
export { PromiseTimeoutError, withTimeout } from './util/promiseUtils';
export { type ReportableErrorLog } from './util/reportableErrorLog';
export {
  OUTBOUND_URL_BLOCKED,
  OutboundUrlBlockedError,
  assertSafeOutboundUrl,
  configureOutboundUrlGuard,
  createOutboundFetch,
  isRetryableOutboundTransportError,
} from './util/ssrfGuard';
export type { OutboundFetch, OutboundFetchOptions } from './util/ssrfGuard';

// Sandbox (concrete implementation; provider details exported for composition)
export { CodeModeDispatcher } from './sandbox/codeMode/CodeModeDispatcher';
export type { CodeModeLogger } from './sandbox/codeMode/CodeModeDispatcher';
export type { CodeModeClientInstall, CodeModeTransport } from './sandbox/codeMode/CodeModeTransport';
export { CodeModeErrorSourceSchema, CodeModeReplySchema, CodeModeRequestSchema } from './sandbox/codeMode/types';
export type {
  CodeModeApprovalHandle,
  CodeModeApprovalOutcome,
  CodeModeApprovalRequest,
  CodeModeDenialCause,
  CodeModeErrorSource,
  CodeModeReply,
  CodeModeRequest,
} from './sandbox/codeMode/types';
export { DaytonaSandboxProvider } from './sandbox/provider/DaytonaProvider';
export type { DaytonaSandboxProviderOptions } from './sandbox/provider/DaytonaProvider';
export {
  DAYTONA_SNAPSHOT_NOT_STARTED_REASON,
  createDaytonaSandboxEnvironment,
} from './sandbox/provider/DaytonaSandboxEnvironment';
export type {
  DaytonaSandboxEnvironment,
  DaytonaSandboxEnvironmentOptions,
} from './sandbox/provider/DaytonaSandboxEnvironment';
export { absolutizeRelativeExecEnv } from './sandbox/provider/execEnv';
export { ensureExecSuccess, shellEscape } from './sandbox/provider/Provider';
export type {
  ExecErrorResult,
  ExecResult,
  ExecSuccessResult,
  SandboxBuild,
  SandboxBuildMetadata,
  SandboxBuildStatus,
  SandboxCreateSecretParams,
  SandboxDeleteSecretParams,
  SandboxExecParams,
  SandboxInit,
  SandboxProvider,
  SandboxUpdateSecretParams,
} from './sandbox/provider/Provider';
export { TFYSandboxProvider } from './sandbox/provider/TFYSandboxProvider';
export { SKILL_DOWNLOAD_TIMEOUT_SECONDS, Sandbox, buildWriteAndRunScriptCommand } from './sandbox/Sandbox';
export type { HarnessSandbox, SandboxInfo } from './sandbox/Sandbox';
export {
  SandboxError,
  SandboxFileNotFoundError,
  SandboxFileTooLargeError,
  SandboxNotAvailableError,
  SandboxPathIsDirectoryError,
  validateNoPathTraversal,
  validateSandboxOwnedByTenant,
} from './sandbox/SandboxErrors';
export { SANDBOX_IMAGE_URI } from './sandbox/sandboxImage';
export { existingSandboxIdForProvider, formatSandboxId, parseSandboxId, rawSandboxId } from './sandbox/sandboxRef';
export type { SandboxRefParts } from './sandbox/sandboxRef';

// Web search
export { ParallelWebSearchProvider } from './web-search/ParallelWebSearchProvider';
export type { ParallelSearchMode, ParallelWebSearchProviderOptions } from './web-search/ParallelWebSearchProvider';
export { WebSearchProviders } from './web-search/WebSearchProvider';
export type {
  IWebSearchProvider,
  WebFetchPage,
  WebFetchPages,
  WebSearchHit,
  WebSearchHits,
} from './web-search/WebSearchProvider';

// Memory
export type { MemoryFact, ScopedMemory } from './memory/ScopedMemory';

// Artifacts
export { ArtifactFilesMetadataSchema, type ArtifactFilesMetadata } from './artifacts/artifactFilesMetadata';
export { ArtifactNameSchema, MAX_ARTIFACT_NAME_LENGTH } from './artifacts/artifactName';
export { artifactFilesPrefix, isSafeRelativePath } from './artifacts/artifactPath';
export { ObjectStoreObjectTooLargeError } from './artifacts/ArtifactsProvider';
export type {
  ArtifactFile,
  ArtifactPushLimits,
  IArtifactsProvider,
  IObjectStore,
  ObjectStoreEntry,
  ObjectStoreGetInput,
  ObjectStoreObject,
  ObjectStoreObjectMetadata,
  ObjectStorePutInput,
} from './artifacts/ArtifactsProvider';

// Attachments
export { AttachmentContentCache } from './attachments/AttachmentContentCache';
export {
  attachmentObjectKey,
  isSafeObjectKeySegment,
  sanitizeFilename,
  sessionAttachmentsPrefix,
} from './attachments/attachmentPath';
export { decodeFileDataUri } from './attachments/dataUri';
export type { DecodedDataUri } from './attachments/dataUri';
export { SessionAttachmentResolver } from './attachments/SessionAttachmentResolver';

// Channels
export type { ChannelDestination, ChannelMessagesPage } from './capabilities/builtins/ChannelTools';
export type { IChannelAdapter } from './channels/ChannelAdapter';

// Skills: the ISkillMounter seam lets hosts plug in their own skill sources
export { InstructionBuilder } from './InstructionBuilder';
export { SKILLS_PREAMBLE, SkillMounter, getSkillPath, renderSkillPromptBody } from './sandbox/skills';
export type { GitSkill, ISkillMounter, Skill } from './sandbox/skills';
