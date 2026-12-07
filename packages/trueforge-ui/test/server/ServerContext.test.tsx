// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  ServerProvider,
  useAgentSessionsServer,
  useCatalogServer,
  useOptionalAgentSessionsServer,
  useOptionalCatalogServer,
  useOptionalRefreshServerCapabilities,
  useOptionalServer,
  useServer,
  useServerCapabilities,
  useServerCapabilitiesSettled,
} from '@/server/ServerContext.js';
import type { AgentBuilderCapabilitiesResponse, AgentUIServer, CatalogServer } from '@/server/types.js';
import { createMockAgentUIServer, tenantSessionSharing } from './mockServer.js';

const catalog: CatalogServer = {
  modelCatalog: {
    getModelProviderCatalog: vi.fn(async () => []),
    listModelProviders: vi.fn(async () => []),
    createModelProvider: vi.fn(async req => ({
      id: 'p1',
      type: req.type,
      name: req.name,
      models: req.models,
    })),
    updateModelProvider: vi.fn(async req => ({
      id: req.id,
      type: req.type,
      name: req.name,
      models: req.models,
    })),
  },
  connectorCatalog: {
    getConnectorCatalog: vi.fn(async () => []),
    getConnector: vi.fn(async ({ id }) => ({
      id,
      name: '',
      description: '',
      url: '',
      auth: { type: 'none' as const },
      requiresAuth: false,
      authenticated: false,
    })),
    listConnectors: vi.fn(async () => []),
    getToolsByConnectorId: vi.fn(async () => []),
    createConnector: vi.fn(async req => ({
      id: 'c1',
      name: req.name,
      description: '',
      url: req.url,
      auth:
        req.auth.type === 'dcr'
          ? { type: 'dcr' as const, authUrl: 'https://example.com/oauth' }
          : req.auth.type === 'header'
            ? { type: 'header' as const }
            : { type: 'none' as const },
      requiresAuth: req.auth.type === 'dcr',
      authenticated: false,
    })),
    updateConnector: vi.fn(async req => ({
      id: req.id,
      name: req.name,
      description: '',
      url: req.url,
      auth:
        req.auth.type === 'dcr'
          ? { type: 'dcr' as const, authUrl: 'https://example.com/oauth' }
          : req.auth.type === 'header'
            ? { type: 'header' as const }
            : { type: 'none' as const },
      requiresAuth: req.auth.type === 'dcr',
      authenticated: false,
    })),
    authenticateConnector: vi.fn(async ({ id }) => ({
      id,
      name: '',
      description: '',
      url: '',
      auth: { type: 'dcr' as const, authUrl: 'https://example.com/oauth' },
      requiresAuth: false,
      authenticated: true,
    })),
    disconnectConnector: vi.fn(async ({ id }) => ({
      id,
      name: '',
      description: '',
      url: '',
      auth: { type: 'none' as const },
      requiresAuth: false,
      authenticated: false,
    })),
  },
};

function wrap(server: AgentUIServer) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <ServerProvider server={server}>{children}</ServerProvider>;
  };
}

describe('ServerProvider', () => {
  it('provides the configured server', () => {
    const server = createMockAgentUIServer();
    const { result } = renderHook(() => useServer(), { wrapper: wrap(server) });

    expect(result.current).toBe(server);
  });

  it('requires a provider for useServer', () => {
    expect(() => renderHook(() => useServer())).toThrow('useServer must be used within a ServerProvider.');
  });

  it('returns null from useOptionalServer outside a provider', () => {
    const { result } = renderHook(() => useOptionalServer());

    expect(result.current).toBeNull();
  });

  it('retains existing capabilities when a refresh fails', async () => {
    const initialCapabilities: AgentBuilderCapabilitiesResponse['data'] = {
      sandbox: { enabled: true, environments: { enabled: true } },
      skill: { enabled: true },
      autoModelRouting: { status: 'not_configured' },
      sessionSharing: tenantSessionSharing,
    };
    const getCapabilities = vi
      .fn()
      .mockResolvedValueOnce({ data: initialCapabilities })
      .mockRejectedValueOnce(new Error('Unavailable'));
    const server = createMockAgentUIServer({ getCapabilities });
    const { result } = renderHook(
      () => ({
        capabilities: useServerCapabilities(),
        refresh: useOptionalRefreshServerCapabilities(),
      }),
      { wrapper: wrap(server) },
    );

    await waitFor(() => expect(result.current.capabilities).toEqual(initialCapabilities));
    act(() => result.current.refresh?.());
    await waitFor(() => expect(getCapabilities).toHaveBeenCalledTimes(2));

    expect(result.current.capabilities).toEqual(initialCapabilities);
  });

  it('uses seeded capabilities without fetching until refresh', async () => {
    const seeded: AgentBuilderCapabilitiesResponse['data'] = {
      sandbox: { enabled: true, environments: { enabled: true } },
      skill: { enabled: false },
      autoModelRouting: { status: 'disabled' },
      sessionSharing: tenantSessionSharing,
    };
    const getCapabilities = vi.fn(async () => ({
      data: {
        ...seeded,
        skill: { enabled: true },
      },
    }));
    const server = createMockAgentUIServer({ getCapabilities });
    const { result } = renderHook(
      () => ({
        capabilities: useServerCapabilities(),
        settled: useServerCapabilitiesSettled(),
        refresh: useOptionalRefreshServerCapabilities(),
      }),
      {
        wrapper: ({ children }) => (
          <ServerProvider server={server} capabilities={seeded}>
            {children}
          </ServerProvider>
        ),
      },
    );

    expect(result.current.settled).toBe(true);
    expect(result.current.capabilities).toEqual(seeded);
    expect(getCapabilities).not.toHaveBeenCalled();

    act(() => result.current.refresh?.());
    await waitFor(() => expect(getCapabilities).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.capabilities).toEqual({ ...seeded, skill: { enabled: true } }));
  });

  it('settles when the initial capabilities request fails', async () => {
    const server = createMockAgentUIServer({
      getCapabilities: async () => {
        throw new Error('Unavailable');
      },
    });
    const { result } = renderHook(
      () => ({
        capabilities: useServerCapabilities(),
        settled: useServerCapabilitiesSettled(),
      }),
      { wrapper: wrap(server) },
    );

    expect(result.current.settled).toBe(false);
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.capabilities).toBeNull();
  });
});

describe('useCatalogServer', () => {
  it('returns server.catalog when present', () => {
    const server = createMockAgentUIServer({ catalog });
    const { result } = renderHook(() => useCatalogServer(), {
      wrapper: wrap(server),
    });
    expect(result.current).toBe(catalog);
  });

  it('throws when catalog is omitted', () => {
    const server = createMockAgentUIServer();
    expect(() => renderHook(() => useCatalogServer(), { wrapper: wrap(server) })).toThrow(
      /requires AgentUIServer\.catalog/,
    );
  });

  it('useOptionalCatalogServer returns null when omitted', () => {
    const server = createMockAgentUIServer();
    const { result } = renderHook(() => useOptionalCatalogServer(), {
      wrapper: wrap(server),
    });
    expect(result.current).toBeNull();
  });

  it('provides the optional agent sessions server', () => {
    const sessions = {
      getAgent: vi.fn(),
      getCodeSnippets: vi.fn(),
      listSessions: vi.fn(async () => ({ data: [] })),
      listSessionEvents: vi.fn(async () => ({ data: [] })),
    };
    const server = createMockAgentUIServer({ sessions });
    const required = renderHook(() => useAgentSessionsServer(), { wrapper: wrap(server) });
    const optional = renderHook(() => useOptionalAgentSessionsServer(), { wrapper: wrap(server) });
    expect(required.result.current).toBe(sessions);
    expect(optional.result.current).toBe(sessions);
  });

  it('handles an omitted agent sessions server', () => {
    const server = createMockAgentUIServer();
    expect(() => renderHook(() => useAgentSessionsServer(), { wrapper: wrap(server) })).toThrow(
      /requires AgentUIServer\.sessions/,
    );
    const { result } = renderHook(() => useOptionalAgentSessionsServer(), { wrapper: wrap(server) });
    expect(result.current).toBeNull();
  });
});
