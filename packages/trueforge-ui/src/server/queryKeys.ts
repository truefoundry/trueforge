import type {
  AgentMetricChartDataRequest,
  AgentMetricRangeRequest,
  ListArtifactsParams,
  ListChannelsParams,
  ListSandboxEnvironmentsParams,
  ListSchedulesParams,
  ListSessionsParams,
  PermissionResourceType,
  SearchAgentsParams,
} from './types.js';

const ROOT = 'trueforge';

/** Prefixes every key with `ROOT` and keeps the segments as a tuple. */
function key<const T extends readonly unknown[]>(...parts: T): readonly [typeof ROOT, ...T] {
  return [ROOT, ...parts];
}

type SessionHistoryPageParams = {
  sessionId: string;
  pageToken?: string;
  /** Session `updatedAt` the page was read against; an edit or branch can reshape older pages too. */
  version: string;
};

/** Query keys for server reads; one QueryClient exists per server, so keys need no server scope. */
export const queryKeys = {
  capabilities: () => key('capabilities'),
  me: () => key('me'),
  permissions: {
    all: () => key('permissions'),
    tenant: () => key('permissions', 'tenant'),
    list: ({ resourceType, resourceIds }: { resourceType: PermissionResourceType; resourceIds: readonly string[] }) =>
      key('permissions', 'resources', resourceType, resourceIds),
    /** Resource type of a `list` key. */
    listResourceType: (queryKey: readonly unknown[]): unknown => queryKey[3],
  },
  catalog: {
    all: () => key('catalog'),
    models: () => key('catalog', 'models'),
    skills: () => key('catalog', 'skills'),
    mcp: () => key('catalog', 'mcp'),
    connectorCatalog: () => key('catalog', 'connector-catalog'),
    mcpConnectors: () => key('catalog', 'mcp-connector'),
    mcpConnector: (connectorId: string) => key('catalog', 'mcp-connector', connectorId),
    mcpToolsAll: () => key('catalog', 'mcp-tools'),
    mcpTools: (connectorId: string) => key('catalog', 'mcp-tools', connectorId),
  },
  agents: {
    all: () => key('agents'),
    search: (params: SearchAgentsParams) => key('agents', 'search', params),
    searchPages: (params: Omit<SearchAgentsParams, 'pageToken'>) => key('agents', 'search-pages', params),
  },
  sessions: {
    all: () => key('sessions'),
    lists: () => key('sessions', 'list'),
    list: (params: ListSessionsParams) => key('sessions', 'list', params),
    /** Infinite pages for the sessions browser; nested under `lists()` so session invalidation reaches them. */
    pages: (params: ListSessionsParams) => key('sessions', 'list', 'pages', params),
    detail: (sessionId: string) => key('sessions', 'detail', sessionId),
    /** Access grants shown in the share dialog. */
    grants: (sessionId: string) => key('sessions', 'grants', sessionId),
    /** Full event timeline as of session `updatedAt`, so a settled turn reads a new entry. */
    events: ({ sessionId, version }: { sessionId: string; version: string }) =>
      key('sessions', 'events', sessionId, version),
  },
  /** Content of saved files; kept outside `sessions` so session invalidation does not load it again. */
  files: {
    src: ({ sessionId, fileId }: { sessionId: string; fileId: string }) => key('files', 'src', sessionId, fileId),
    label: ({ sessionId, fileId }: { sessionId: string; fileId: string }) => key('files', 'label', sessionId, fileId),
  },
  /** Chat history pages; kept outside `sessions` so session-list invalidation does not evict them. */
  sessionHistory: {
    session: (sessionId: string) => key('session-history', sessionId),
    page: (params: SessionHistoryPageParams) => key('session-history', params.sessionId, params),
  },
  /** Admin settings lists; mutations also invalidate the matching `catalog` entries pickers read. */
  settings: {
    all: () => key('settings'),
    configuration: () => key('settings', 'configuration'),
    modelProviderCatalog: () => key('settings', 'model-provider-catalog'),
    modelProviders: () => key('settings', 'model-providers'),
    connectors: (query?: string) => key('settings', 'connectors', query ?? ''),
    connector: (id: string) => key('settings', 'connector', id),
    connectorToolsAll: () => key('settings', 'connector-tools'),
    connectorTools: (id: string) => key('settings', 'connector-tools', id),
    skillCatalog: () => key('settings', 'skill-catalog'),
    skills: (query?: string) => key('settings', 'skills', query ?? ''),
    sandboxProviderCatalog: () => key('settings', 'sandbox-provider-catalog'),
    sandboxProviders: (query?: string) => key('settings', 'sandbox-providers', query ?? ''),
    webSearchProviderCatalog: () => key('settings', 'web-search-provider-catalog'),
    webSearchProviders: (query?: string) => key('settings', 'web-search-providers', query ?? ''),
    memoryProviders: () => key('settings', 'memory-providers'),
    decisionModelCatalog: () => key('settings', 'decision-model-catalog'),
    decisionModels: () => key('settings', 'decision-models'),
  },
  agentDetails: {
    all: () => key('agent-details'),
    agent: (agentId: string) => key('agent-details', 'agent', agentId),
    namedChat: ({ agentId, agentName }: { agentId: string; agentName: string }) =>
      key('agent-details', 'named-chat', agentId, agentName),
    codeSnippets: (agentId: string) => key('agent-details', 'code-snippets', agentId),
  },
  schedules: {
    all: () => key('schedules'),
    list: (params: ListSchedulesParams) => key('schedules', 'list', params),
    detail: (scheduleId: string) => key('schedules', 'detail', scheduleId),
    runs: (scheduleId: string) => key('schedules', 'runs', scheduleId),
    forAgents: (agentIds: readonly string[]) => key('schedules', 'for-agents', agentIds),
  },
  channels: {
    all: () => key('channels'),
    list: (params: ListChannelsParams) => key('channels', 'list', params),
    detail: (channelId: string) => key('channels', 'detail', channelId),
    getAgentChannels: (agentIds: readonly string[]) => key('channels', 'get-agent-channels', agentIds),
  },
  environments: {
    all: () => key('environments'),
    list: (params: ListSandboxEnvironmentsParams) => key('environments', 'list', params),
    allPages: (params: ListSandboxEnvironmentsParams) => key('environments', 'all-pages', params),
    detail: (name: string) => key('environments', 'detail', name),
  },
  artifacts: {
    /** Prefix of every `list` key, so a mutation can refresh the Artifacts page without touching file listings. */
    lists: () => key('artifacts', 'list'),
    list: (params: ListArtifactsParams) => key('artifacts', 'list', params),
    /** Infinite pages for the composer picker; nested under `lists()` so artifact invalidation reaches them. */
    pages: (params: Omit<ListArtifactsParams, 'pageToken'>) => key('artifacts', 'list', 'pages', params),
    /** Prefix of every session card `session` key. */
    sessions: () => key('artifacts', 'session'),
    session: (sessionId: string) => key('artifacts', 'session', sessionId),
    /** Access grants shown in the artifact share dialog. */
    grants: (artifactId: string) => key('artifacts', 'grants', artifactId),
    /** One artifact's metadata; attachment chips use this when list caches miss. */
    detail: (artifactId: string) => key('artifacts', 'detail', artifactId),
    /** Prefix of every listing of one artifact version. */
    filesOf: (artifactKey: string) => key('artifacts', 'files', artifactKey),
    /** `artifactKey` carries the artifact version, so a new version lists afresh. */
    files: ({ artifactKey, path }: { artifactKey: string; path: string }) =>
      key('artifacts', 'files', artifactKey, path),
  },
  metrics: {
    all: () => key('metrics'),
    charts: () => key('metrics', 'charts'),
    meters: (params: AgentMetricRangeRequest) => key('metrics', 'meters', params),
    chartData: (params: AgentMetricChartDataRequest) => key('metrics', 'chart-data', params),
  },
};
