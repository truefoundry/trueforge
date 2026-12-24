import type {
  AgentBuilderCapabilitiesResponse,
  AgentMetricsServer,
  AgentSessionsServer,
  AgentUIServer,
  ArtifactServer,
  CatalogServer,
  ChannelServer,
  SandboxEnvironmentServer,
  ScheduleServer,
} from '@/server/types.js';
import { allSettingsSections } from './settingsCapabilityFixture.js';

export const autoNotConfigured: AgentBuilderCapabilitiesResponse['data']['autoModelRouting'] = {
  status: 'not_supported',
};

export const tenantSessionSharing: AgentBuilderCapabilitiesResponse['data']['sessionSharing'] = {
  granularity: 'tenant',
};

async function unavailable(): Promise<never> {
  throw new Error('Unexpected mock server call');
}

async function* emptyTurnStream() {}

export function createMockCatalog(overrides: Partial<CatalogServer> = {}): CatalogServer {
  return {
    modelCatalog: {
      getModelProviderCatalog: async () => [],
      listModelProviders: async () => [],
      createModelProvider: unavailable,
      updateModelProvider: unavailable,
    },
    connectorCatalog: {
      getConnectorCatalog: async () => [],
      listConnectors: async () => [],
      getConnector: unavailable,
      getToolsByConnectorId: async () => [],
      createConnector: unavailable,
      updateConnector: unavailable,
      authenticateConnector: unavailable,
      disconnectConnector: unavailable,
    },
    ...overrides,
  };
}

export function createMockAgentSessionsServer(overrides: Partial<AgentSessionsServer> = {}): AgentSessionsServer {
  return {
    getAgent: unavailable,
    getCodeSnippets: async () => [],
    listSessions: async () => ({ data: [] }),
    listSessionEvents: async () => ({ data: [] }),
    ...overrides,
  };
}

export function createMockScheduleServer(overrides: Partial<ScheduleServer> = {}): ScheduleServer {
  return {
    listSchedules: async () => ({ data: [] }),
    getSchedule: unavailable,
    createSchedule: unavailable,
    updateSchedule: unavailable,
    deleteSchedule: unavailable,
    listScheduleRuns: async () => [],
    createScheduleRun: unavailable,
    ...overrides,
  };
}

export function createMockChannelServer(overrides: Partial<ChannelServer> = {}): ChannelServer {
  return {
    listChannels: async () => ({ data: [] }),
    getChannel: unavailable,
    createChannel: unavailable,
    updateChannel: unavailable,
    deleteChannel: unavailable,
    ...overrides,
  };
}

export function createMockSandboxEnvironmentServer(
  overrides: Partial<SandboxEnvironmentServer> = {},
): SandboxEnvironmentServer {
  return {
    listEnvironments: async () => ({ data: [] }),
    getEnvironment: unavailable,
    createEnvironment: unavailable,
    createOrUpdateEnvironment: unavailable,
    setEnvironmentEnabled: unavailable,
    setDefaultEnvironment: unavailable,
    deleteEnvironment: unavailable,
    ...overrides,
  };
}

export function createMockArtifactServer(overrides: Partial<ArtifactServer> = {}): ArtifactServer {
  return {
    listArtifacts: async () => ({ data: [] }),
    listSessionArtifacts: async () => [],
    getArtifact: unavailable,
    listArtifactFiles: async () => [],
    updateArtifact: unavailable,
    deleteArtifact: unavailable,
    readArtifactFile: unavailable,
    ...overrides,
  };
}

export function createMockAgentMetricsServer(overrides: Partial<AgentMetricsServer> = {}): AgentMetricsServer {
  return {
    getCharts: async () => [],
    getMeters: async () => [],
    getChartData: unavailable,
    ...overrides,
  };
}

export function createMockCapabilities(
  overrides: Partial<AgentBuilderCapabilitiesResponse['data']> = {},
): AgentBuilderCapabilitiesResponse['data'] {
  return {
    sandbox: { enabled: true, environments: { enabled: true } },
    skill: { enabled: true },
    settings: allSettingsSections(true),
    autoModelRouting: { status: 'disabled' },
    channels: { enabled: true },
    sessionSharing: tenantSessionSharing,
    ...overrides,
  };
}

export function createMockAgentUIServer(overrides: Partial<AgentUIServer> = {}): AgentUIServer {
  return {
    createSession: unavailable,
    listSessions: unavailable,
    getSession: unavailable,
    updateSession: unavailable,
    createTurn: emptyTurnStream,
    sendTurnEvents: unavailable,
    subscribeToTurn: emptyTurnStream,
    cancelSession: unavailable,
    listTurns: unavailable,
    getTurn: unavailable,
    listEvents: unavailable,
    getCapabilities: async () => ({ data: createMockCapabilities() }),
    getModels: async () => [],
    getSkills: async () => [],
    getMcp: async () => [],
    searchAgents: async () => ({ data: [] }),
    saveAgent: unavailable,
    ...overrides,
  };
}
