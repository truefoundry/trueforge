import {
  AssistantRuntimeProvider,
  useAui,
  useAuiState,
  useExternalStoreRuntime,
  type AttachmentAdapter,
  type PendingAttachment,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import { useQuery } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createArtifactAttachment } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useState, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ComposerLeftSection, ComposerRightSection, ComposerSendButton } from '@/atoms/ComposerSections.js';
import { useServerQueryClient } from '@/server/queryClient.js';
import { queryKeys } from '@/server/queryKeys.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type { AgentBuilderCapabilitiesResponse, AgentSessionsServer, AgentSpec } from '@/server/types.js';
import { RuntimeHarness } from '../containers/RuntimeHarness.js';
import {
  createMockAgentSessionsServer,
  createMockAgentUIServer,
  createMockArtifactServer,
  tenantSessionSharing,
} from '../server/mockServer.js';

const specState = vi.hoisted(() => ({
  agentSpec: null as AgentSpec | null,
  isSpecLoading: false,
  specLoadFailed: false,
  draftSessionId: undefined as string | undefined,
}));

vi.mock('@truefoundry/trueforge-assistant-ui-runtime', async importOriginal => ({
  ...(await importOriginal<typeof import('@truefoundry/trueforge-assistant-ui-runtime')>()),
  useTrueForgeAgentSpec: () => ({
    agentSpec: specState.agentSpec,
    isSpecLoading: specState.isSpecLoading,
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

function AttachmentRuntimeHarness({ children }: { children: ReactNode }) {
  const adapter: AttachmentAdapter = {
    accept: '*',
    add: async ({ file }) =>
      ({
        id: `pending-${file.name}`,
        type: 'file',
        name: file.name,
        contentType: file.type,
        file,
        status: { type: 'requires-action', reason: 'composer-send' },
      }) satisfies PendingAttachment,
    remove: async () => {},
    send: async attachment => ({
      ...attachment,
      status: { type: 'complete' },
      content: [
        {
          type: 'file',
          data: 'data:application/octet-stream;base64,AA==',
          mimeType: attachment.contentType ?? 'application/octet-stream',
          filename: attachment.name,
        },
      ],
    }),
  };
  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages: [],
    convertMessage: message => message,
    onNew: async () => {},
    adapters: { attachments: adapter },
  });
  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
}

function AttachmentProbe() {
  const aui = useAui();
  const attachments = useAuiState(state => state.composer.attachments);
  return (
    <>
      <output aria-label="Composer attachments">{attachments.map(attachment => attachment.name).join(',')}</output>
      <button
        type="button"
        onClick={() => {
          void aui.composer().addAttachment(
            createArtifactAttachment({
              artifactId: 'a1',
              name: 'Q4 brief',
            }),
          );
          void aui.composer().addAttachment({
            type: 'file',
            name: 'notes.txt',
            contentType: 'text/plain',
            content: [{ type: 'file', mimeType: 'text/plain', filename: 'notes.txt', data: 'hello' }],
          });
        }}
      >
        Stage attachments
      </button>
    </>
  );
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

function PrefetchAgentDetails({ agentId, getAgent }: { agentId: string; getAgent: AgentSessionsServer['getAgent'] }) {
  const queryClient = useServerQueryClient();
  const detailQuery = useQuery(
    {
      queryKey: queryKeys.agentDetails.agent(agentId),
      queryFn: () => getAgent({ agentId }),
    },
    queryClient,
  );
  return <output aria-label="Prefetched agent">{detailQuery.data?.name ?? ''}</output>;
}

function renderLeftSection({
  onAttach,
  disabled = false,
  isRunning = false,
}: {
  onAttach?: () => void;
  disabled?: boolean;
  isRunning?: boolean;
} = {}) {
  return render(
    <RuntimeHarness messages={[]}>
      <ComposerLeftSection disabled={disabled} isRunning={isRunning} {...(onAttach == null ? {} : { onAttach })} />
    </RuntimeHarness>,
  );
}

describe('ComposerLeftSection', () => {
  beforeEach(() => {
    specState.agentSpec = null;
    specState.isSpecLoading = false;
    specState.specLoadFailed = false;
    specState.draftSessionId = undefined;
  });

  it('renders an attachment button that adds files or photos directly', () => {
    const onAttach = vi.fn();
    specState.agentSpec = null;
    renderLeftSection({ onAttach });

    const trigger = screen.getByRole('button', { name: 'Add Files or photos' });
    expect(trigger).toHaveAttribute('type', 'button');
    expect(trigger).not.toHaveAttribute('title');
    expect(trigger.querySelector('svg')).toHaveClass('lucide-paperclip');
    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Add files');
    expect(screen.queryByRole('button', { name: 'Attach' })).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(onAttach).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });

  it('renders nothing when attachment handling is unavailable', () => {
    specState.agentSpec = null;
    const { container } = renderLeftSection({ disabled: true, isRunning: true });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows Add artifact after Add Files when artifacts are enabled', () => {
    const onAttach = vi.fn();
    specState.agentSpec = {
      model: { type: 'fixed', name: 'openai/gpt-4.1' },
      config: { artifacts: { enabled: true } },
    };
    const server = createMockAgentUIServer({ artifacts: createMockArtifactServer() });

    render(
      <RuntimeHarness messages={[]}>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ComposerLeftSection disabled={false} isRunning={false} onAttach={onAttach} />
        </ServerProvider>
      </RuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const items = screen.getAllByRole('menuitem');
    expect(items.map(item => item.textContent)).toEqual(['Add Files or photos', 'Add artifact']);
  });

  it('hides Add artifact when the spec has Artifacts turned off', () => {
    const onAttach = vi.fn();
    specState.agentSpec = {
      model: { type: 'fixed', name: 'openai/gpt-4.1' },
      config: { artifacts: { enabled: false } },
    };
    const server = createMockAgentUIServer({ artifacts: createMockArtifactServer() });

    render(
      <RuntimeHarness messages={[]}>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ComposerLeftSection disabled={false} isRunning={false} onAttach={onAttach} />
        </ServerProvider>
      </RuntimeHarness>,
    );

    expect(screen.getByRole('button', { name: 'Add Files or photos' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Add artifact' })).not.toBeInTheDocument();
  });

  it('hides Add artifact on a named chat when the published agent has Artifacts off', async () => {
    const onAttach = vi.fn();
    specState.agentSpec = null;
    const getAgent = vi.fn(async () => ({
      agentId: 'support',
      name: 'support',
      agentSpec: {
        model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
        config: { artifacts: { enabled: false } },
      },
    }));
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer(),
      sessions: createMockAgentSessionsServer({ getAgent }),
    });

    render(
      <RuntimeHarness messages={[]}>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
            <ComposerLeftSection disabled={false} isRunning={false} onAttach={onAttach} />
          </ShellModeProvider>
        </ServerProvider>
      </RuntimeHarness>,
    );

    await waitFor(() => expect(getAgent).toHaveBeenCalledWith({ agentId: 'support' }));
    expect(screen.getByRole('button', { name: 'Add Files or photos' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Add artifact' })).not.toBeInTheDocument();
  });

  it('shows Add artifact on a named chat when the published agent has Artifacts on', async () => {
    const onAttach = vi.fn();
    specState.agentSpec = null;
    const getAgent = vi.fn(async () => ({
      agentId: 'support',
      name: 'support',
      agentSpec: {
        model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
        config: { artifacts: { enabled: true } },
      },
    }));
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer(),
      sessions: createMockAgentSessionsServer({ getAgent }),
    });

    render(
      <RuntimeHarness messages={[]}>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
            <ComposerLeftSection disabled={false} isRunning={false} onAttach={onAttach} />
          </ShellModeProvider>
        </ServerProvider>
      </RuntimeHarness>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(screen.getByRole('menuitem', { name: 'Add artifact' })).toBeInTheDocument();
  });

  it('keeps Add artifact when a named-chat refresh fails after Artifacts was confirmed on', async () => {
    specState.agentSpec = null;
    const getAgent = vi.fn(async () => {
      if (getAgent.mock.calls.length === 1) {
        return {
          agentId: 'support',
          name: 'support',
          agentSpec: {
            model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
            config: { artifacts: { enabled: true } },
          },
        };
      }
      throw new Error('refresh failed');
    });
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer(),
      sessions: createMockAgentSessionsServer({ getAgent }),
    });

    render(
      <RuntimeHarness messages={[]}>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
            <RefreshNamedChat />
            <ComposerLeftSection disabled={false} isRunning={false} onAttach={() => undefined} />
          </ShellModeProvider>
        </ServerProvider>
      </RuntimeHarness>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(screen.getByRole('menuitem', { name: 'Add artifact' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh named agent' }));
    await waitFor(() => expect(getAgent).toHaveBeenCalledTimes(2));
    if (screen.queryByRole('menuitem', { name: 'Add artifact' }) == null) {
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    }
    expect(screen.getByRole('menuitem', { name: 'Add artifact' })).toBeInTheDocument();
  });

  it('hides Add artifact on an unnamed immutable session without an agent to confirm Artifacts with', async () => {
    const getAgent = vi.fn(async () => ({
      agentId: 'support',
      name: 'support',
      agentSpec: {
        model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
        config: { artifacts: { enabled: true } },
      },
    }));
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer(),
      sessions: createMockAgentSessionsServer({ getAgent }),
    });

    render(
      <RuntimeHarness messages={[]}>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ShellModeProvider agentConfig={{ mode: 'AgentLibrary' }}>
            <OpenUnnamedHistorySession />
            <ComposerLeftSection disabled={false} isRunning={false} onAttach={() => undefined} />
          </ShellModeProvider>
        </ServerProvider>
      </RuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open unnamed session' }));

    expect(screen.getByRole('button', { name: 'Add Files or photos' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
    expect(getAgent).not.toHaveBeenCalled();
  });

  it('resolves a named chat by agent name before loading the published Artifacts setting', async () => {
    const onAttach = vi.fn();
    specState.agentSpec = null;
    const getAgent = vi.fn(async ({ agentId }: { agentId: string }) => {
      if (agentId !== 'agt_support') {
        throw new Error(`Agent not found: ${agentId}`);
      }
      return {
        agentId: 'agt_support',
        name: 'support',
        agentSpec: {
          model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
          config: { artifacts: { enabled: true } },
        },
      };
    });
    const searchAgents = vi.fn(async ({ query }: { query?: string }) => ({
      data: query === 'support' ? [{ name: 'support', agentId: 'agt_support' }] : [],
    }));
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer(),
      sessions: createMockAgentSessionsServer({ getAgent }),
      searchAgents,
    });

    render(
      <RuntimeHarness messages={[]}>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
            <ComposerLeftSection disabled={false} isRunning={false} onAttach={onAttach} />
          </ShellModeProvider>
        </ServerProvider>
      </RuntimeHarness>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(screen.getByRole('menuitem', { name: 'Add artifact' })).toBeInTheDocument();
    expect(getAgent).toHaveBeenCalledWith({ agentId: 'agt_support' });
    expect(getAgent).not.toHaveBeenCalledWith({ agentId: 'support' });
  });

  it('does not reuse a cached agent-details read for a name-based named chat', async () => {
    specState.agentSpec = null;
    const getAgent = vi.fn(async ({ agentId }: { agentId: string }) => {
      if (agentId === 'support') {
        return {
          agentId: 'support',
          name: 'other',
          agentSpec: {
            model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
            config: { artifacts: { enabled: false } },
          },
        };
      }
      if (agentId === 'agt_support') {
        return {
          agentId: 'agt_support',
          name: 'support',
          agentSpec: {
            model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
            config: { artifacts: { enabled: true } },
          },
        };
      }
      throw new Error(`Agent not found: ${agentId}`);
    });
    const searchAgents = vi.fn(async ({ query }: { query?: string }) => ({
      data: query === 'support' ? [{ name: 'support', agentId: 'agt_support' }] : [],
    }));
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer(),
      sessions: createMockAgentSessionsServer({ getAgent }),
      searchAgents,
    });

    render(
      <RuntimeHarness messages={[]}>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <PrefetchAgentDetails agentId="support" getAgent={getAgent} />
          <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
            <ComposerLeftSection disabled={false} isRunning={false} onAttach={() => undefined} />
          </ShellModeProvider>
        </ServerProvider>
      </RuntimeHarness>,
    );

    await waitFor(() => expect(screen.getByLabelText('Prefetched agent')).toHaveTextContent('other'));
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(screen.getByRole('menuitem', { name: 'Add artifact' })).toBeInTheDocument();
    expect(getAgent).toHaveBeenCalledWith({ agentId: 'agt_support' });
  });

  it('loads the published Artifacts setting when name search fails', async () => {
    specState.agentSpec = null;
    const getAgent = vi.fn(async ({ agentId }: { agentId: string }) => ({
      agentId,
      name: 'support',
      agentSpec: {
        model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
        config: { artifacts: { enabled: true } },
      },
    }));
    const searchAgents = vi.fn(async () => {
      throw new Error('search unavailable');
    });
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer(),
      sessions: createMockAgentSessionsServer({ getAgent }),
      searchAgents,
    });

    render(
      <RuntimeHarness messages={[]}>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
            <ComposerLeftSection disabled={false} isRunning={false} onAttach={() => undefined} />
          </ShellModeProvider>
        </ServerProvider>
      </RuntimeHarness>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(screen.getByRole('menuitem', { name: 'Add artifact' })).toBeInTheDocument();
    expect(getAgent).toHaveBeenCalledWith({ agentId: 'support' });
  });

  it('keeps Add artifact hidden while a resumed draft spec is still loading', async () => {
    const server = createMockAgentUIServer({ artifacts: createMockArtifactServer() });

    function LoadingDraftComposer() {
      const [specReady, setSpecReady] = useState(false);
      specState.draftSessionId = 'draft-1';
      specState.isSpecLoading = !specReady;
      specState.agentSpec = {
        model: { type: 'fixed', name: 'openai/gpt-4.1' },
        config: { artifacts: { enabled: specReady } },
      };
      return (
        <>
          <ComposerLeftSection disabled={false} isRunning={false} onAttach={() => undefined} />
          <AttachmentProbe />
          <button type="button" onClick={() => setSpecReady(true)}>
            Finish spec load
          </button>
        </>
      );
    }

    render(
      <AttachmentRuntimeHarness>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <LoadingDraftComposer />
        </ServerProvider>
      </AttachmentRuntimeHarness>,
    );

    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stage attachments' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('Q4 brief');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Finish spec load' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(screen.getByRole('menuitem', { name: 'Add artifact' })).toBeInTheDocument();
    expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('Q4 brief');
  });

  it('hides Add artifact and keeps staged chips when the resumed draft spec failed to load', async () => {
    specState.agentSpec = {
      model: { type: 'fixed', name: 'openai/gpt-4.1' },
      config: { artifacts: { enabled: true } },
    };
    specState.draftSessionId = 'draft-1';
    specState.specLoadFailed = true;
    const server = createMockAgentUIServer({ artifacts: createMockArtifactServer() });

    render(
      <AttachmentRuntimeHarness>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ComposerLeftSection disabled={false} isRunning={false} onAttach={() => undefined} />
          <AttachmentProbe />
        </ServerProvider>
      </AttachmentRuntimeHarness>,
    );

    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stage attachments' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('Q4 brief');
    });
    expect(screen.queryByRole('menuitem', { name: 'Add artifact' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('Q4 brief');
  });

  it('keeps staged artifact chips when named-agent lookup fails', async () => {
    specState.agentSpec = null;
    const getAgent = vi.fn(async () => {
      throw new Error('temporary lookup failure');
    });
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer(),
      sessions: createMockAgentSessionsServer({ getAgent }),
    });

    render(
      <AttachmentRuntimeHarness>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
            <ComposerLeftSection disabled={false} isRunning={false} onAttach={() => undefined} />
            <AttachmentProbe />
          </ShellModeProvider>
        </ServerProvider>
      </AttachmentRuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stage attachments' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('Q4 brief');
    });
    await waitFor(() => expect(getAgent).toHaveBeenCalled());
    expect(screen.queryByRole('menuitem', { name: 'Add artifact' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('Q4 brief');
    expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('notes.txt');
  });

  it('drops staged artifact attachments when Artifacts is turned off', async () => {
    const server = createMockAgentUIServer({ artifacts: createMockArtifactServer() });

    function SpecToggleComposer() {
      const [artifactsOn, setArtifactsOn] = useState(true);
      specState.agentSpec = {
        model: { type: 'fixed', name: 'openai/gpt-4.1' },
        config: { artifacts: { enabled: artifactsOn } },
      };
      return (
        <>
          <ComposerLeftSection disabled={false} isRunning={false} onAttach={() => undefined} />
          <AttachmentProbe />
          <button type="button" onClick={() => setArtifactsOn(false)}>
            Turn artifacts off
          </button>
        </>
      );
    }

    render(
      <AttachmentRuntimeHarness>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <SpecToggleComposer />
        </ServerProvider>
      </AttachmentRuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stage attachments' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('Q4 brief');
    });
    expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('notes.txt');

    fireEvent.click(screen.getByRole('button', { name: 'Turn artifacts off' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Composer attachments')).toHaveTextContent('notes.txt');
    });
    expect(screen.getByLabelText('Composer attachments')).not.toHaveTextContent('Q4 brief');
  });
});

describe('ComposerRightSection', () => {
  it('reserves no default UI in either idle or running state', () => {
    const { container, rerender } = render(<ComposerRightSection disabled={false} isRunning={false} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<ComposerRightSection disabled isRunning />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ComposerSendButton', () => {
  it('disables submission until the composer can submit', () => {
    const onSubmit = vi.fn();
    const { rerender } = render(
      <ComposerSendButton
        disabled={false}
        canSubmit={false}
        isRunning={false}
        hasContent={false}
        onSubmit={onSubmit}
      />,
    );

    const unavailableButton = screen.getByRole('button', { name: 'Send message' });
    expect(unavailableButton).toBeDisabled();
    fireEvent.click(unavailableButton);
    expect(onSubmit).not.toHaveBeenCalled();

    rerender(<ComposerSendButton disabled={false} canSubmit isRunning={false} hasContent onSubmit={onSubmit} />);
    const availableButton = screen.getByRole('button', { name: 'Send message' });
    expect(availableButton).toBeEnabled();
    expect(availableButton).not.toHaveAttribute('title');
    fireEvent.click(availableButton);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('uses blockedReason as the send tooltip while submission is blocked', () => {
    render(
      <ComposerSendButton
        disabled={false}
        canSubmit={false}
        isRunning={false}
        hasContent
        blockedReason="Loading environment…"
        onSubmit={() => {}}
      />,
    );

    const blocked = screen.getByRole('button', { name: 'Loading environment…' });
    expect(blocked).toBeDisabled();
    expect(blocked).not.toHaveAttribute('title');
    fireEvent.mouseEnter(blocked.parentElement!);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Loading environment…');
  });

  it('shows cancel only while running with an empty composer', () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    render(
      <ComposerSendButton
        disabled={false}
        canSubmit={false}
        isRunning
        hasContent={false}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(cancelButton).toHaveTextContent('Cancel');
    expect(screen.queryByRole('button', { name: 'Send message' })).not.toBeInTheDocument();
    fireEvent.click(cancelButton);
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows send while running when the composer has content', () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    render(
      <ComposerSendButton disabled={false} canSubmit isRunning hasContent onSubmit={onSubmit} onCancel={onCancel} />,
    );

    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('shows disabled send while running with content that cannot submit', () => {
    render(
      <ComposerSendButton
        disabled={false}
        canSubmit={false}
        isRunning
        hasContent
        onSubmit={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
  });

  it('disables cancellation when no cancel handler is supplied', () => {
    render(<ComposerSendButton disabled={false} canSubmit={false} isRunning hasContent={false} onSubmit={() => {}} />);

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});
