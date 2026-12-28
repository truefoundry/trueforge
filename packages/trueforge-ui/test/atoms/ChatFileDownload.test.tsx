import { AssistantRuntimeProvider, useExternalStoreRuntime, type ThreadMessageLike } from '@assistant-ui/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatFileDownload } from '@/atoms/ChatFileDownload.js';
import { FilePreviewLoaderScope, FilePreviewProvider, FilePreviewTurnScope } from '@/filePreview/FilePreviewContext.js';
import { useServerQueryClient } from '@/server/queryClient.js';
import { queryKeys } from '@/server/queryKeys.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type { AgentBuilderCapabilitiesResponse, AgentSessionsServer, AgentSpec } from '@/server/types.js';
import {
  createMockAgentSessionsServer,
  createMockAgentUIServer,
  createMockArtifactServer,
  tenantSessionSharing,
} from '../server/mockServer.js';

const specState = vi.hoisted(() => ({
  agentSpec: {
    model: { type: 'fixed', name: 'openai/gpt-4.1' },
    config: { artifacts: { enabled: true } },
  } as AgentSpec | null,
  specLoadFailed: false,
  draftSessionId: undefined as string | undefined,
}));

vi.mock('@truefoundry/trueforge-assistant-ui-runtime', async importOriginal => ({
  ...(await importOriginal<typeof import('@truefoundry/trueforge-assistant-ui-runtime')>()),
  useTrueForgeAgentSpec: () => ({
    agentSpec: specState.agentSpec,
    isSpecLoading: false,
    specLoadFailed: specState.specLoadFailed,
    draftSessionId: specState.draftSessionId,
  }),
}));

const enabledCapabilities: AgentBuilderCapabilitiesResponse['data'] = {
  sandbox: { enabled: true },
  skill: { enabled: true },
  autoModelRouting: { status: 'disabled' },
  sessionSharing: tenantSessionSharing,
  artifacts: { status: 'enabled' },
};

function WithArtifacts({ children, artifactsEnabled = true }: { children: ReactNode; artifactsEnabled?: boolean }) {
  specState.agentSpec = {
    model: { type: 'fixed', name: 'openai/gpt-4.1' },
    config: { artifacts: { enabled: artifactsEnabled } },
  };
  const server = createMockAgentUIServer({ artifacts: createMockArtifactServer() });
  return (
    <ServerProvider server={server} capabilities={enabledCapabilities}>
      {children}
    </ServerProvider>
  );
}

function WithNamedChat({
  children,
  getAgent,
  capabilities = enabledCapabilities,
}: {
  children: ReactNode;
  getAgent: AgentSessionsServer['getAgent'];
  capabilities?: AgentBuilderCapabilitiesResponse['data'];
}) {
  specState.agentSpec = null;
  const server = createMockAgentUIServer({
    artifacts: createMockArtifactServer(),
    sessions: createMockAgentSessionsServer({ getAgent }),
  });
  return (
    <ServerProvider server={server} capabilities={capabilities}>
      <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>{children}</ShellModeProvider>
    </ServerProvider>
  );
}

function RefreshNamedChat() {
  const queryClient = useServerQueryClient();
  const refreshNamedChat = () => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.agentDetails.namedChat({ agentId: 'support', agentName: 'support' }),
    });
  };
  return (
    <button type="button" onClick={refreshNamedChat}>
      Refresh named agent
    </button>
  );
}

function namedAgent({ artifactsEnabled }: { artifactsEnabled: boolean }) {
  return {
    agentId: 'support',
    name: 'support',
    agentSpec: {
      model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
      config: { artifacts: { enabled: artifactsEnabled } },
    },
  };
}

function OpenUnnamedHistorySession() {
  const shell = useShellMode();
  const openUnnamedSession = () => {
    shell.openHistorySession({ sessionId: 'session-1', isMutable: false });
  };
  return (
    <button type="button" onClick={openUnnamedSession}>
      Open unnamed session
    </button>
  );
}

function WithUnnamedSession({
  children,
  getAgent,
}: {
  children: ReactNode;
  getAgent: AgentSessionsServer['getAgent'];
}) {
  specState.agentSpec = null;
  specState.specLoadFailed = false;
  specState.draftSessionId = undefined;
  const server = createMockAgentUIServer({
    artifacts: createMockArtifactServer(),
    sessions: createMockAgentSessionsServer({ getAgent }),
  });
  return (
    <ServerProvider server={server} capabilities={enabledCapabilities}>
      <ShellModeProvider agentConfig={{ mode: 'AgentLibrary' }}>
        <OpenUnnamedHistorySession />
        {children}
      </ShellModeProvider>
    </ServerProvider>
  );
}

/** ChatFileDownload save actions need an assistant runtime; download tests share the same wrapper. */
function WithRuntime({ children }: { children: ReactNode }) {
  const runtime = useExternalStoreRuntime({
    messages: [] as ThreadMessageLike[],
    isRunning: false,
    convertMessage: (next: ThreadMessageLike) => next,
    onNew: async () => {},
  });
  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
}

/** Enables inline previews, so image, PDF and HTML artifacts render as preview cards. */
function WithPreviews({
  children,
  load = async () => new Blob(['x']),
}: {
  children: ReactNode;
  load?: () => Promise<Blob>;
}) {
  return (
    <WithRuntime>
      <FilePreviewProvider>
        <FilePreviewTurnScope turnId="turn-1">
          <FilePreviewLoaderScope load={load}>{children}</FilePreviewLoaderScope>
        </FilePreviewTurnScope>
      </FilePreviewProvider>
    </WithRuntime>
  );
}

describe('ChatFileDownload', () => {
  beforeEach(() => {
    specState.agentSpec = {
      model: { type: 'fixed', name: 'openai/gpt-4.1' },
      config: { artifacts: { enabled: true } },
    };
    specState.specLoadFailed = false;
    specState.draftSessionId = undefined;
  });

  it('renders direct download links with singular and plural summaries', () => {
    const { rerender } = render(
      <WithRuntime>
        <ChatFileDownload
          files={[{ name: 'report.pdf', path: '/report.pdf' }]}
          fileDownloadBaseUrl="https://files.example.com"
        />
      </WithRuntime>,
    );

    expect(screen.getByText('1 file generated')).toBeInTheDocument();
    const reportLink = screen.getByRole('link', { name: 'Download report.pdf' });
    expect(reportLink).toHaveAttribute('href', 'https://files.example.com/report.pdf');
    expect(reportLink).toHaveAttribute('download', 'report.pdf');

    rerender(
      <WithRuntime>
        <ChatFileDownload
          files={[
            { name: 'report.pdf', path: '/report.pdf' },
            { name: 'data.csv', path: '/data.csv' },
          ]}
          fileDownloadBaseUrl="/downloads"
        />
      </WithRuntime>,
    );
    expect(screen.getByText('2 files generated')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download data.csv' })).toHaveAttribute('href', '/downloads/data.csv');
  });

  it('encodes artifact names that would otherwise break or rewrite the URL', () => {
    render(
      <WithRuntime>
        <ChatFileDownload
          files={[
            { name: 'my report#final,v2.csv', path: '/tmp/my report#final,v2.csv' },
            { name: 'a&b?c%d.txt', path: '/tmp/a&b?c%d.txt' },
            { name: 'ünïcode.txt', path: '/tmp/ünïcode.txt' },
          ]}
          fileDownloadBaseUrl="https://files.example.com"
        />
      </WithRuntime>,
    );

    expect(screen.getByRole('link', { name: 'Download my report#final,v2.csv' })).toHaveAttribute(
      'href',
      'https://files.example.com/tmp/my%20report%23final%2Cv2.csv',
    );
    expect(screen.getByRole('link', { name: 'Download a&b?c%d.txt' })).toHaveAttribute(
      'href',
      'https://files.example.com/tmp/a%26b%3Fc%25d.txt',
    );
    expect(screen.getByRole('link', { name: 'Download ünïcode.txt' })).toHaveAttribute(
      'href',
      'https://files.example.com/tmp/%C3%BCn%C3%AFcode.txt',
    );
  });

  it('encodes the download link on a preview card too', () => {
    render(
      <WithPreviews>
        <ChatFileDownload
          files={[{ name: 'chart #1?.png', path: '/tmp/chart #1?.png' }]}
          fileDownloadBaseUrl="https://files.example.com"
        />
      </WithPreviews>,
    );

    expect(screen.getByRole('link', { name: 'Download chart #1?.png' })).toHaveAttribute(
      'href',
      'https://files.example.com/tmp/chart%20%231%3F.png',
    );
  });

  it('shows save next to download on chips when preview is unavailable', () => {
    render(
      <WithRuntime>
        <WithArtifacts>
          <ChatFileDownload
            files={[
              { name: 'styles.css', path: '/styles.css' },
              { name: 'script.js', path: '/script.js' },
            ]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithArtifacts>
      </WithRuntime>,
    );

    expect(screen.getByRole('button', { name: 'Save styles.css' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save script.js' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download script.js' })).toBeInTheDocument();
  });

  it('shows the same preview card for source files as for html', async () => {
    render(
      <WithPreviews>
        <WithArtifacts>
          <ChatFileDownload
            files={[
              { name: 'index.html', path: '/index.html' },
              { name: 'styles.css', path: '/styles.css' },
              { name: 'script.js', path: '/script.js' },
            ]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithArtifacts>
      </WithPreviews>,
    );

    expect(screen.queryByText(/files generated/)).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Enlarge preview of index.html' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enlarge preview of styles.css' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enlarge preview of script.js' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save styles.css' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save script.js' })).toBeInTheDocument();
  });

  it('keeps a sandbox file card static when the file has no preview', async () => {
    render(
      <WithPreviews load={async () => new Blob(['PK\0\0'])}>
        <WithArtifacts>
          <ChatFileDownload
            files={[{ name: 'bundle.zip', path: '/bundle.zip' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithArtifacts>
      </WithPreviews>,
    );

    expect(await screen.findByText('ZIP')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enlarge preview of bundle.zip' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download bundle.zip' })).toBeInTheDocument();
  });

  it('hides Save when the chat has Artifacts turned off', () => {
    render(
      <WithRuntime>
        <WithArtifacts artifactsEnabled={false}>
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithArtifacts>
      </WithRuntime>,
    );

    expect(screen.queryByRole('button', { name: 'Save styles.css' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
  });

  it('hides Save when tenant artifacts are disabled', () => {
    specState.agentSpec = {
      model: { type: 'fixed', name: 'openai/gpt-4.1' },
      config: { artifacts: { enabled: true } },
    };
    const server = createMockAgentUIServer({ artifacts: createMockArtifactServer() });
    render(
      <WithRuntime>
        <ServerProvider server={server} capabilities={{ ...enabledCapabilities, artifacts: { status: 'disabled' } }}>
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </ServerProvider>
      </WithRuntime>,
    );

    expect(screen.queryByRole('button', { name: 'Save styles.css' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
  });

  it('hides Save on a named chat while the published agent lookup is pending', () => {
    const getAgent = vi.fn(() => new Promise<never>(() => undefined));
    render(
      <WithRuntime>
        <WithNamedChat getAgent={getAgent}>
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithNamedChat>
      </WithRuntime>,
    );

    expect(screen.queryByRole('button', { name: 'Save styles.css' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
  });

  it('shows Save on a named chat when the published agent lookup fails', async () => {
    const getAgent = vi.fn(async () => {
      throw new Error('temporary lookup failure');
    });
    render(
      <WithRuntime>
        <WithNamedChat getAgent={getAgent}>
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithNamedChat>
      </WithRuntime>,
    );

    await waitFor(() => expect(getAgent).toHaveBeenCalled());
    expect(await screen.findByRole('button', { name: 'Save styles.css' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
  });

  it('hides Save on a named chat when lookup fails and tenant artifacts are disabled', async () => {
    const getAgent = vi.fn(async () => {
      throw new Error('temporary lookup failure');
    });
    render(
      <WithRuntime>
        <WithNamedChat getAgent={getAgent} capabilities={{ ...enabledCapabilities, artifacts: { status: 'disabled' } }}>
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithNamedChat>
      </WithRuntime>,
    );

    await waitFor(() => expect(getAgent).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Save styles.css' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
  });

  it('keeps Save hidden when a named-chat refresh fails after Artifacts was confirmed off', async () => {
    const getAgent = vi.fn(async () => {
      if (getAgent.mock.calls.length === 1) return namedAgent({ artifactsEnabled: false });
      throw new Error('refresh failed');
    });
    render(
      <WithRuntime>
        <WithNamedChat getAgent={getAgent}>
          <RefreshNamedChat />
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithNamedChat>
      </WithRuntime>,
    );

    await waitFor(() => expect(getAgent).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Save styles.css' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh named agent' }));
    await waitFor(() => expect(getAgent).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Save styles.css' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
  });

  it('keeps Save visible when a named-chat refresh fails after Artifacts was confirmed on', async () => {
    const getAgent = vi.fn(async () => {
      if (getAgent.mock.calls.length === 1) return namedAgent({ artifactsEnabled: true });
      throw new Error('refresh failed');
    });
    render(
      <WithRuntime>
        <WithNamedChat getAgent={getAgent}>
          <RefreshNamedChat />
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithNamedChat>
      </WithRuntime>,
    );

    expect(await screen.findByRole('button', { name: 'Save styles.css' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh named agent' }));
    await waitFor(() => expect(getAgent).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: 'Save styles.css' })).toBeInTheDocument();
  });

  it('hides Save when the resumed draft spec failed to load', () => {
    specState.specLoadFailed = true;
    specState.draftSessionId = 'draft-1';
    render(
      <WithRuntime>
        <WithArtifacts>
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithArtifacts>
      </WithRuntime>,
    );

    expect(screen.queryByRole('button', { name: 'Save styles.css' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
  });

  it('hides Save on an unnamed immutable session without an agent to confirm Artifacts with', () => {
    const getAgent = vi.fn(async () => namedAgent({ artifactsEnabled: true }));
    render(
      <WithRuntime>
        <WithUnnamedSession getAgent={getAgent}>
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </WithUnnamedSession>
      </WithRuntime>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open unnamed session' }));

    expect(screen.queryByRole('button', { name: 'Save styles.css' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
    expect(getAgent).not.toHaveBeenCalled();
  });

  it('hides Save without shell mode when there is no agent identity to confirm Artifacts with', () => {
    specState.agentSpec = null;
    const getAgent = vi.fn(async () => namedAgent({ artifactsEnabled: true }));
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer(),
      sessions: createMockAgentSessionsServer({ getAgent }),
    });
    render(
      <WithRuntime>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ChatFileDownload
            files={[{ name: 'styles.css', path: '/styles.css' }]}
            fileDownloadBaseUrl="https://files.example.com"
          />
        </ServerProvider>
      </WithRuntime>,
    );

    expect(screen.queryByRole('button', { name: 'Save styles.css' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download styles.css' })).toBeInTheDocument();
    expect(getAgent).not.toHaveBeenCalled();
  });

  it('shows per-file progress and suppresses duplicate artifact downloads', async () => {
    let resolveDownload: (() => void) | undefined;
    const downloadPromise = new Promise<void>(resolve => {
      resolveDownload = resolve;
    });
    const onDownloadArtifact = vi.fn(() => downloadPromise);
    render(
      <WithRuntime>
        <ChatFileDownload
          files={[{ name: 'bundle.zip', path: '/bundle.zip' }]}
          onDownloadArtifact={onDownloadArtifact}
        />
      </WithRuntime>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Download bundle.zip' }));
    expect(onDownloadArtifact).toHaveBeenCalledWith('/bundle.zip', 'bundle.zip');

    const downloading = screen.getByRole('button', { name: 'Downloading bundle.zip' });
    expect(downloading).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    fireEvent.click(downloading);
    expect(onDownloadArtifact).toHaveBeenCalledOnce();

    if (resolveDownload === undefined) {
      throw new Error('Expected the download resolver to be assigned');
    }
    const completeDownload = resolveDownload;
    await act(async () => {
      completeDownload();
      await downloadPromise;
    });

    expect(screen.getByRole('button', { name: 'Download bundle.zip' })).not.toHaveAttribute('aria-busy');
    expect(screen.queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument();
  });

  it('renders read-only filenames without interactive download controls', () => {
    render(
      <WithRuntime>
        <ChatFileDownload
          readOnly
          files={[
            { name: 'one.txt', path: '/one.txt' },
            { name: 'two.txt', path: '/two.txt' },
          ]}
          fileDownloadBaseUrl="/downloads"
          onDownloadArtifact={vi.fn(async () => {})}
        />
      </WithRuntime>,
    );

    expect(screen.getByText('one.txt')).toBeInTheDocument();
    expect(screen.getByText('two.txt')).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryByLabelText(/Download /)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save / })).not.toBeInTheDocument();
  });

  it('shows a read-only tooltip on hover when configured', () => {
    render(
      <WithRuntime>
        <ChatFileDownload
          readOnly
          readOnlyTooltip="Download File is not available in read-only mode"
          files={[{ name: 'report.txt', path: '/report.txt' }]}
        />
      </WithRuntime>,
    );

    fireEvent.mouseEnter(screen.getByText('report.txt').parentElement ?? screen.getByText('report.txt'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Download File is not available in read-only mode');
  });

  it('marks files as unavailable when no download mechanism is configured', () => {
    render(
      <WithRuntime>
        <ChatFileDownload files={[{ name: 'offline.txt', path: '/offline.txt' }]} />
      </WithRuntime>,
    );

    const unavailable = screen.getByLabelText('Download offline.txt');
    expect(unavailable).not.toHaveAttribute('href');
    expect(unavailable).toHaveClass('pointer-events-none', 'opacity-60');
    expect(screen.queryByRole('link', { name: 'Download offline.txt' })).not.toBeInTheDocument();
  });
});
