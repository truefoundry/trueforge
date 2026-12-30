// @vitest-environment jsdom
import { AssistantRuntimeProvider, useExternalStoreRuntime, type ThreadMessageLike } from '@assistant-ui/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { trueForgeExtras, type TrueForgeRuntimeExtras } from '@truefoundry/trueforge-assistant-ui-runtime';
import { describe, expect, it, vi } from 'vitest';

import { DraftCatalogProvider } from '@/atoms/draft/DraftCatalogProvider.js';
import { McpAuthContainer } from '@/containers/McpAuthContainer.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { AgentUIServer } from '@/server/types.js';
import { createMockAgentUIServer, createMockCatalog } from '../server/mockServer.js';

const GITHUB_SERVER = { id: 'srv-1', name: 'github', authUrl: 'https://example.com/auth/github' };
const SLACK_SERVER = { id: 'srv-2', name: 'slack', authUrl: 'https://example.com/auth/slack' };
const SERVERS = [GITHUB_SERVER, SLACK_SERVER];
const PENDING = { mcpServers: SERVERS };

function McpAuthHarness({
  pendingMcpAuth,
  continueMcpAuth,
  isRunning = false,
  server,
}: {
  pendingMcpAuth: TrueForgeRuntimeExtras['pendingMcpAuth'];
  continueMcpAuth: TrueForgeRuntimeExtras['continueMcpAuth'];
  isRunning?: boolean;
  server?: AgentUIServer;
}) {
  const messages: ThreadMessageLike[] = [];
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning,
    convertMessage: (m: ThreadMessageLike) => m,
    onNew: async () => {},
    extras: trueForgeExtras.provide({
      pendingApprovals: [],
      pendingToolResponses: [],
      pendingMcpAuth,
      resumeUnavailable: false,
      sandboxId: undefined,
      respondToToolApproval: async () => {},
      respondToToolResponse: async () => {},
      continueMcpAuth,
      downloadSandboxFile: async () => new Blob(),
      cancel: async () => {},
      resetFromTurn: async () => {},
      reload: () => {},
      hasOlderHistory: false,
      isLoadingOlderHistory: false,
      loadOlderHistory: async () => {},
      draft: null,
      lastUsedModel: undefined,
    }),
  });

  const content = (
    <AssistantRuntimeProvider runtime={runtime}>
      <McpAuthContainer />
    </AssistantRuntimeProvider>
  );

  return server ? (
    <ServerProvider server={server}>
      <DraftCatalogProvider>{content}</DraftCatalogProvider>
    </ServerProvider>
  ) : (
    content
  );
}

describe('McpAuthContainer', () => {
  it('renders nothing when there is no pending MCP auth', () => {
    render(<McpAuthHarness pendingMcpAuth={null} continueMcpAuth={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /continue/i })).not.toBeInTheDocument();
  });

  it('renders a Connect button per server that opens auth in a new tab', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<McpAuthHarness pendingMcpAuth={PENDING} continueMcpAuth={vi.fn().mockResolvedValue(undefined)} />);
    expect(screen.getByText('github')).toBeInTheDocument();
    expect(screen.getByText('slack')).toBeInTheDocument();

    const connectButtons = screen.getAllByRole('button', { name: /connect/i });
    expect(connectButtons).toHaveLength(2);

    const [githubButton, slackButton] = connectButtons;
    if (githubButton === undefined || slackButton === undefined) {
      throw new Error('Expected connector buttons');
    }
    fireEvent.click(githubButton);
    fireEvent.click(slackButton);

    expect(openSpy).toHaveBeenCalledWith('https://example.com/auth/github', '_blank', 'noopener,noreferrer');
    expect(openSpy).toHaveBeenCalledWith('https://example.com/auth/slack', '_blank', 'noopener,noreferrer');
    openSpy.mockRestore();
  });

  it('calls resume when Continue is clicked', () => {
    const continueMcpAuth = vi.fn().mockResolvedValue(undefined);
    render(<McpAuthHarness pendingMcpAuth={PENDING} continueMcpAuth={continueMcpAuth} isRunning={false} />);

    fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    expect(continueMcpAuth).toHaveBeenCalledTimes(1);
  });

  it('keeps Continue enabled while the thread is running with pending MCP auth', () => {
    const continueMcpAuth = vi.fn().mockResolvedValue(undefined);
    render(<McpAuthHarness pendingMcpAuth={PENDING} continueMcpAuth={continueMcpAuth} isRunning={true} />);
    const continueButton = screen.getByRole('button', { name: /continue/i });
    expect(continueButton).toBeEnabled();
    fireEvent.click(continueButton);
    expect(continueMcpAuth).toHaveBeenCalledTimes(1);
  });

  it('shows each successful catalog connection and resumes once all servers are connected', async () => {
    let resolveResume: (() => void) | undefined;
    const continueMcpAuth = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveResume = resolve;
        }),
    );
    const authenticateConnector = vi.fn().mockResolvedValue({ status: 'AUTHENTICATED' });
    const getConnector = vi.fn(async ({ id }: { id: string }) => ({
      id,
      name: id,
      description: '',
      url: 'https://example.test/mcp',
      auth: { type: 'dcr' as const },
      requiresAuth: false,
      authenticated: true,
    }));
    const catalog = createMockCatalog({
      connectorCatalog: {
        ...createMockCatalog().connectorCatalog,
        authenticateConnector,
        getConnector,
      },
    });
    const server = createMockAgentUIServer({ catalog });

    render(<McpAuthHarness pendingMcpAuth={PENDING} continueMcpAuth={continueMcpAuth} server={server} />);

    const firstConnect = screen.getAllByRole('button', { name: 'Connect' })[0];
    if (!firstConnect) throw new Error('Expected the first MCP Connect button');
    fireEvent.click(firstConnect);

    await waitFor(() => expect(screen.getByText('Connected')).toBeInTheDocument());
    expect(getConnector).toHaveBeenCalled();
    expect(continueMcpAuth).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(screen.getAllByText('Connected')).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled());
    expect(continueMcpAuth).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveResume?.();
    });
    // Successful Continue hides the prompt immediately so it cannot be clicked twice
    // while the turn wakes; a later mcp.auth_required can bring Connect back.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument());
  });

  it('keeps a failed catalog connection available without resuming', async () => {
    const continueMcpAuth = vi.fn().mockResolvedValue(undefined);
    const authenticateConnector = vi.fn().mockRejectedValue(new Error('Authorization failed'));
    const catalog = createMockCatalog({
      connectorCatalog: {
        ...createMockCatalog().connectorCatalog,
        authenticateConnector,
      },
    });
    const server = createMockAgentUIServer({ catalog });

    render(<McpAuthHarness pendingMcpAuth={PENDING} continueMcpAuth={continueMcpAuth} server={server} />);

    const firstConnect = screen.getAllByRole('button', { name: 'Connect' })[0];
    if (!firstConnect) throw new Error('Expected the first MCP Connect button');
    fireEvent.click(firstConnect);

    await waitFor(() => expect(authenticateConnector).toHaveBeenCalledTimes(1));
    expect(screen.getAllByRole('button', { name: 'Connect' })).toHaveLength(2);
    expect(continueMcpAuth).not.toHaveBeenCalled();
  });

  it('does not mark a server connected when AUTHENTICATED is not confirmed', async () => {
    const continueMcpAuth = vi.fn().mockResolvedValue(undefined);
    const authenticateConnector = vi.fn().mockResolvedValue({ status: 'AUTHENTICATED' });
    const getConnector = vi.fn(async ({ id }: { id: string }) => ({
      id,
      name: id,
      description: '',
      url: 'https://example.test/mcp',
      auth: { type: 'dcr' as const },
      requiresAuth: true,
      authenticated: false,
    }));
    const catalog = createMockCatalog({
      connectorCatalog: {
        ...createMockCatalog().connectorCatalog,
        authenticateConnector,
        getConnector,
      },
    });
    const server = createMockAgentUIServer({ catalog });

    render(
      <McpAuthHarness
        pendingMcpAuth={{ mcpServers: [GITHUB_SERVER] }}
        continueMcpAuth={continueMcpAuth}
        server={server}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(getConnector).toHaveBeenCalledWith({ id: GITHUB_SERVER.id }));
    expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument();
    expect(screen.queryByText('Connected')).not.toBeInTheDocument();
    expect(continueMcpAuth).not.toHaveBeenCalled();
  });

  it('allows retrying Continue when resume fails', async () => {
    const continueMcpAuth = vi.fn().mockRejectedValue(new Error('Resume failed'));
    const authenticateConnector = vi.fn().mockResolvedValue({ status: 'AUTHENTICATED' });
    const getConnector = vi.fn(async ({ id }: { id: string }) => ({
      id,
      name: id,
      description: '',
      url: 'https://example.test/mcp',
      auth: { type: 'dcr' as const },
      requiresAuth: false,
      authenticated: true,
    }));
    const catalog = createMockCatalog({
      connectorCatalog: {
        ...createMockCatalog().connectorCatalog,
        authenticateConnector,
        getConnector,
      },
    });
    const server = createMockAgentUIServer({ catalog });

    render(
      <McpAuthHarness
        pendingMcpAuth={{ mcpServers: [GITHUB_SERVER] }}
        continueMcpAuth={continueMcpAuth}
        server={server}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(continueMcpAuth).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(continueMcpAuth).toHaveBeenCalledTimes(2));
  });

  it('confirms chat MCP auth through getMcpConnector when settings getConnector is forbidden', async () => {
    const continueMcpAuth = vi.fn().mockResolvedValue(undefined);
    const authenticateConnector = vi.fn().mockResolvedValue({ status: 'AUTHENTICATED' });
    const getConnector = vi.fn(async () => {
      throw new Error('Forbidden');
    });
    const getMcpConnector = vi.fn(async ({ connectorId }: { connectorId: string }) => ({
      id: connectorId,
      name: connectorId,
      authenticated: true,
    }));
    const catalog = createMockCatalog({
      connectorCatalog: {
        ...createMockCatalog().connectorCatalog,
        authenticateConnector,
        getConnector,
      },
    });
    const server = createMockAgentUIServer({ catalog, getMcpConnector });

    render(
      <McpAuthHarness
        pendingMcpAuth={{ mcpServers: [GITHUB_SERVER] }}
        continueMcpAuth={continueMcpAuth}
        server={server}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(getMcpConnector).toHaveBeenCalledWith({ connectorId: GITHUB_SERVER.id }));
    await waitFor(() => expect(continueMcpAuth).toHaveBeenCalledTimes(1));
    // Auto-Continue after the only server connects hides the card on success.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument());
    expect(getConnector).not.toHaveBeenCalled();
  });

  it('does not resume a paused turn after the prompt unmounts mid-authorize', async () => {
    const continueMcpAuth = vi.fn().mockResolvedValue(undefined);
    let resolveAuth: ((value: { status: string }) => void) | undefined;
    const authenticateConnector = vi.fn(
      () =>
        new Promise<{ status: string }>(resolve => {
          resolveAuth = resolve;
        }),
    );
    const getConnector = vi.fn(async ({ id }: { id: string }) => ({
      id,
      name: id,
      description: '',
      url: 'https://example.test/mcp',
      auth: { type: 'dcr' as const },
      requiresAuth: false,
      authenticated: true,
    }));
    const catalog = createMockCatalog({
      connectorCatalog: {
        ...createMockCatalog().connectorCatalog,
        authenticateConnector,
        getConnector,
      },
    });
    const server = createMockAgentUIServer({ catalog });

    const { unmount } = render(
      <McpAuthHarness
        pendingMcpAuth={{ mcpServers: [GITHUB_SERVER] }}
        continueMcpAuth={continueMcpAuth}
        server={server}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(authenticateConnector).toHaveBeenCalledTimes(1));
    unmount();

    await act(async () => {
      resolveAuth?.({ status: 'AUTHENTICATED' });
    });

    expect(continueMcpAuth).not.toHaveBeenCalled();
  });

  it('deduplicates repeated MCP servers in the rendered prompt', () => {
    const oodle = { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/auth/oodle' };
    render(
      <McpAuthHarness
        pendingMcpAuth={{ mcpServers: [oodle, oodle, oodle] }}
        continueMcpAuth={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getAllByText('oodle-mcp')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /connect/i })).toHaveLength(1);
  });

  it('preserves connected state when a concurrent sub-agent adds another server to the same pause', async () => {
    const continueMcpAuth = vi.fn().mockResolvedValue(undefined);
    const authenticateConnector = vi.fn().mockResolvedValue({ status: 'AUTHENTICATED' });
    const getConnector = vi.fn(async ({ id }: { id: string }) => ({
      id,
      name: id,
      description: '',
      url: 'https://example.test/mcp',
      auth: { type: 'dcr' as const },
      requiresAuth: false,
      authenticated: true,
    }));
    const catalog = createMockCatalog({
      connectorCatalog: {
        ...createMockCatalog().connectorCatalog,
        authenticateConnector,
        getConnector,
      },
    });
    const server = createMockAgentUIServer({ catalog });

    const { rerender } = render(
      <McpAuthHarness
        pendingMcpAuth={{ mcpServers: [GITHUB_SERVER, SLACK_SERVER] }}
        continueMcpAuth={continueMcpAuth}
        server={server}
      />,
    );

    const firstConnect = screen.getAllByRole('button', { name: 'Connect' })[0];
    if (!firstConnect) throw new Error('Expected first Connect button');
    fireEvent.click(firstConnect);

    await waitFor(() => expect(screen.getByText('Connected')).toBeInTheDocument());

    const linearServer = { id: 'srv-3', name: 'linear', authUrl: 'https://example.com/auth/linear' };
    rerender(
      <McpAuthHarness
        pendingMcpAuth={{ mcpServers: [GITHUB_SERVER, SLACK_SERVER, linearServer] }}
        continueMcpAuth={continueMcpAuth}
        server={server}
      />,
    );

    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(await screen.findByText('linear')).toBeInTheDocument();
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Connect' })).toHaveLength(2);
    expect(continueMcpAuth).not.toHaveBeenCalled();
  });
});
