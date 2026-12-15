'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

import { CanCreateAgentProvider } from '../hooks/useCanCreateAgent.js';
import {
  createServerQueryClient,
  rescopeServerQueryClient,
  ServerQueryClientContext,
  useMountServerQueryClient,
  useServerQueryClient,
} from './queryClient.js';
import { queryKeys } from './queryKeys.js';
import type {
  AgentBuilderCapabilitiesResponse,
  AgentMetricsServer,
  AgentSessionsServer,
  AgentUIServer,
  ArtifactServer,
  CatalogServer,
  ChannelServer,
  ConfigurationServer,
  PermissionsServer,
  SandboxEnvironmentServer,
  ScheduleServer,
} from './types.js';

const ServerContext = createContext<AgentUIServer | null>(null);
const ServerCapabilitiesContext = createContext<{
  capabilities: AgentBuilderCapabilitiesResponse['data'] | null;
  settled: boolean;
  refresh: () => void;
} | null>(null);

export function ServerProvider({
  server,
  capabilities,
  children,
}: {
  server: AgentUIServer;
  /** Host-loaded flags. Skips the mount capabilities request until a later refresh. */
  capabilities?: AgentBuilderCapabilitiesResponse['data'];
  children: ReactNode;
}) {
  const [queryClient] = useState(createServerQueryClient);
  useMountServerQueryClient(queryClient);
  const [scope, setScope] = useState({ server, generation: 0 });
  if (scope.server !== server) {
    // A swapped server must never read the previous server's cache.
    const generation = scope.generation + 1;
    rescopeServerQueryClient({ queryClient, scope: generation });
    setScope({ server, generation });
  }
  return (
    <ServerQueryClientContext.Provider value={queryClient}>
      <ServerScope server={server} capabilities={capabilities}>
        {children}
      </ServerScope>
    </ServerQueryClientContext.Provider>
  );
}

function ServerScope({
  server,
  capabilities: capabilitiesSeed,
  children,
}: {
  server: AgentUIServer;
  capabilities?: AgentBuilderCapabilitiesResponse['data'];
  children: ReactNode;
}) {
  const queryClient = useServerQueryClient();
  // Captured once so a re-render does not move the seed's timestamp and mark it stale.
  const seededAtRef = useRef<number | undefined>(undefined);
  if (capabilitiesSeed != null && seededAtRef.current == null) {
    seededAtRef.current = Date.now();
  }
  const seededAt = seededAtRef.current;
  const capabilitiesQuery = useQuery(
    {
      queryKey: queryKeys.capabilities(),
      queryFn: async () => (await server.getCapabilities()).data,
      // After a server swap, keep the previous flags until the new ones load so gated chrome does not flicker closed.
      placeholderData: keepPreviousData,
      // A host that already loaded capabilities (boot) should not pay for the same request on mount.
      ...(capabilitiesSeed == null || seededAt == null
        ? {}
        : { initialData: capabilitiesSeed, initialDataUpdatedAt: seededAt }),
    },
    queryClient,
  );
  const refreshCapabilities = useCallback(() => {
    // Cancel any in-flight first load so invalidate always starts a fresh request
    // (invalidate alone reuses a pending query that still has no data).
    void queryClient
      .cancelQueries({ queryKey: queryKeys.capabilities() })
      .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.capabilities() }));
  }, [queryClient]);

  const capabilities = capabilitiesQuery.data ?? null;
  // initialData is success data that has not been fetched, so isFetched stays false until a refresh.
  const capabilitiesSettled = capabilitiesQuery.isSuccess || capabilitiesQuery.isFetched;
  const capabilitiesValue = useMemo(
    () => ({ capabilities, settled: capabilitiesSettled, refresh: refreshCapabilities }),
    [capabilities, capabilitiesSettled, refreshCapabilities],
  );

  return (
    <ServerContext.Provider value={server}>
      <ServerCapabilitiesContext.Provider value={capabilitiesValue}>
        <CanCreateAgentProvider permissionsServer={server.permissions ?? null}>{children}</CanCreateAgentProvider>
      </ServerCapabilitiesContext.Provider>
    </ServerContext.Provider>
  );
}

export function useServer(): AgentUIServer {
  const server = useContext(ServerContext);
  if (server == null) {
    throw new Error('useServer must be used within a ServerProvider.');
  }
  return server;
}

export function useOptionalServer(): AgentUIServer | null {
  return useContext(ServerContext);
}

export function useServerCapabilities(): AgentBuilderCapabilitiesResponse['data'] | null {
  return useContext(ServerCapabilitiesContext)?.capabilities ?? null;
}

export function useServerCapabilitiesSettled(): boolean {
  return useContext(ServerCapabilitiesContext)?.settled ?? false;
}

export function useOptionalRefreshServerCapabilities(): (() => void) | null {
  return useContext(ServerCapabilitiesContext)?.refresh ?? null;
}

export function useCatalogServer(): CatalogServer {
  const server = useServer();
  if (server.catalog == null) {
    throw new Error('useCatalogServer requires AgentUIServer.catalog. Pass catalog to createTrueForgeServer.');
  }
  return server.catalog;
}

export function useOptionalCatalogServer(): CatalogServer | null {
  return useOptionalServer()?.catalog ?? null;
}

export function useAgentSessionsServer(): AgentSessionsServer {
  const sessions = useServer().sessions;
  if (sessions == null) {
    throw new Error('useAgentSessionsServer requires AgentUIServer.sessions.');
  }
  return sessions;
}

export function useOptionalAgentSessionsServer(): AgentSessionsServer | null {
  return useOptionalServer()?.sessions ?? null;
}

export function useAgentMetricsServer(): AgentMetricsServer {
  const metrics = useServer().metrics;
  if (metrics == null) {
    throw new Error('useAgentMetricsServer requires AgentUIServer.metrics.');
  }
  return metrics;
}

export function useOptionalAgentMetricsServer(): AgentMetricsServer | null {
  return useOptionalServer()?.metrics ?? null;
}

export function useScheduleServer(): ScheduleServer {
  const server = useServer();
  if (server.schedules == null) {
    throw new Error('useScheduleServer requires AgentUIServer.schedules. Pass schedules to createTrueForgeServer.');
  }
  return server.schedules;
}

export function useOptionalScheduleServer(): ScheduleServer | null {
  return useOptionalServer()?.schedules ?? null;
}

export function useChannelServer(): ChannelServer {
  const server = useServer();
  if (server.channels == null) {
    throw new Error('useChannelServer requires AgentUIServer.channels. Pass channels to createTrueForgeServer.');
  }
  return server.channels;
}

export function useOptionalChannelServer(): ChannelServer | null {
  return useOptionalServer()?.channels ?? null;
}

export function useSandboxEnvironmentServer(): SandboxEnvironmentServer {
  const server = useServer();
  if (server.sandboxEnvironments == null) {
    throw new Error(
      'useSandboxEnvironmentServer requires AgentUIServer.sandboxEnvironments. Pass sandboxEnvironments to createTrueForgeServer.',
    );
  }
  return server.sandboxEnvironments;
}

export function useOptionalSandboxEnvironmentServer(): SandboxEnvironmentServer | null {
  return useOptionalServer()?.sandboxEnvironments ?? null;
}

export function useArtifactServer(): ArtifactServer {
  const server = useServer();
  if (server.artifacts == null) {
    throw new Error('useArtifactServer requires AgentUIServer.artifacts. Pass artifacts to createTrueForgeServer.');
  }
  return server.artifacts;
}

export function useOptionalArtifactServer(): ArtifactServer | null {
  return useOptionalServer()?.artifacts ?? null;
}

export function useOptionalPermissionsServer(): PermissionsServer | null {
  return useOptionalServer()?.permissions ?? null;
}

export function useOptionalConfigurationServer(): ConfigurationServer | null {
  return useOptionalServer()?.configuration ?? null;
}
