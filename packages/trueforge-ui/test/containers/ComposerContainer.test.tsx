// @vitest-environment jsdom
import type { AppendMessage } from '@assistant-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AnalyticsProvider } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { PASTE_ATTACHMENT_MIN_CHARS } from '@/constants/attachments.js';
import { canSubmitComposer, ComposerContainer } from '@/containers/ComposerContainer.js';
import { ComposerBusyProvider } from '@/hooks/useComposerBusyState.js';
import {
  CustomActionRenderersProvider,
  type CustomActionRendererProps,
} from '@/server/CustomActionRenderersContext.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type { AgentSpec, AgentUIServer, SandboxEnvironment } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { createMockAgentUIServer, createMockSandboxEnvironmentServer } from '../server/mockServer.js';
import { RuntimeHarness } from './RuntimeHarness.js';

const agentSpecState: { agentSpec: AgentSpec | undefined; draftSessionId?: string } = {
  agentSpec: { model: { type: 'fixed', name: 'test/model' }, config: { sandbox: { enabled: true } } },
};

const toolResponsesState = vi.hoisted(() => ({
  pending: [] as Array<{ toolCallId: string; toolName?: string; args?: Record<string, unknown> }>,
  respond: vi.fn(),
}));

const approvalsState = vi.hoisted(() => ({
  pending: [] as Array<{
    approvalId: string;
    threadId: string;
    toolName: string;
    args: Record<string, unknown>;
    argsText: string;
  }>,
}));

const cancelMock = vi.hoisted(() => vi.fn());
const updateAgentSpecMock = vi.hoisted(() => vi.fn());

vi.mock('@truefoundry/trueforge-assistant-ui-runtime', async importOriginal => ({
  ...(await importOriginal<typeof import('@truefoundry/trueforge-assistant-ui-runtime')>()),
  useTrueForgeCancel: () => cancelMock,
  useTrueForgeToolResponses: () => toolResponsesState,
  useTrueForgeApprovals: () => approvalsState,
  useTrueForgeAgentSpec: () => ({
    agentSpec: agentSpecState.agentSpec,
    draftSessionId: agentSpecState.draftSessionId,
  }),
  useTrueForgeUpdateAgentSpec: () => updateAgentSpecMock,
  useTrueForgeLastUsedModel: () => undefined,
}));

function SecretSelectProbe({ onSubmit }: CustomActionRendererProps) {
  return (
    <button type="button" onClick={() => onSubmit('chosen-secret')}>
      Secret selector
    </button>
  );
}

function renderComposer(onNew?: (message: AppendMessage) => Promise<void>) {
  return render(
    <RuntimeHarness messages={[]} onNew={onNew}>
      <ComposerBusyProvider>
        <ComposerContainer />
      </ComposerBusyProvider>
    </RuntimeHarness>,
  );
}

const defaultSandboxEnv: SandboxEnvironment = {
  id: 'e1',
  name: 'team-base',
  description: 'Team base',
  status: 'ready',
  enabled: true,
  isDefault: true,
  statusReason: null,
  manifest: { name: 'team-base', description: 'Team base' },
  createdBySubject: { subjectId: 'user-1', subjectType: 'user', subjectDisplayName: 'alice' },
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-02T00:00:00.000Z',
};

function renderMutableComposer({
  onNew,
  listEnvironments,
  getCapabilities,
}: {
  onNew?: (message: AppendMessage) => Promise<void>;
  listEnvironments?: () => Promise<{ data: SandboxEnvironment[] }>;
  getCapabilities?: AgentUIServer['getCapabilities'];
} = {}) {
  const server = createMockAgentUIServer({
    sandboxEnvironments: createMockSandboxEnvironmentServer({
      listEnvironments: listEnvironments ?? (async () => ({ data: [defaultSandboxEnv] })),
    }),
    ...(getCapabilities === undefined ? {} : { getCapabilities }),
  });

  function Tree({ children }: { children: ReactNode }) {
    return (
      <ServerProvider server={server}>
        <ShellModeProvider
          agentConfig={{
            mode: 'AgentComposer',
            defaultAgentSpec: { model: { type: 'fixed', name: 'test/model' } },
          }}
        >
          <SlotsProvider
            overrides={{
              ComposerRightSection: () => <></>,
              DraftComposerRightSection: () => <></>,
            }}
          >
            <RuntimeHarness messages={[]} onNew={onNew}>
              <ComposerBusyProvider>{children}</ComposerBusyProvider>
            </RuntimeHarness>
          </SlotsProvider>
        </ShellModeProvider>
      </ServerProvider>
    );
  }

  const result = render(
    <Tree>
      <ComposerContainer />
    </Tree>,
  );
  return {
    ...result,
    rerenderComposer: () =>
      result.rerender(
        <Tree>
          <ComposerContainer />
        </Tree>,
      ),
  };
}

describe('canSubmitComposer', () => {
  it.each([
    { name: 'New Chat', requiresModel: true, hasModel: true },
    { name: 'Try Agent', requiresModel: false, hasModel: false },
    { name: 'Build Agent', requiresModel: true, hasModel: true },
  ])('allows attachment-only submission in $name', ({ requiresModel, hasModel }) => {
    expect(
      canSubmitComposer({
        disabled: false,
        hasText: false,
        hasAttachments: true,
        requiresModel,
        hasModel,
      }),
    ).toBe(true);
  });

  it('blocks empty messages and mutable drafts without a model', () => {
    expect(
      canSubmitComposer({
        disabled: false,
        hasText: false,
        hasAttachments: false,
        requiresModel: false,
        hasModel: false,
      }),
    ).toBe(false);
    expect(
      canSubmitComposer({
        disabled: false,
        hasText: false,
        hasAttachments: true,
        requiresModel: true,
        hasModel: false,
      }),
    ).toBe(false);
  });

  it('blocks submission while models or sandbox are still loading', () => {
    expect(
      canSubmitComposer({
        disabled: false,
        hasText: true,
        hasAttachments: false,
        requiresModel: true,
        hasModel: true,
        isBlocked: true,
      }),
    ).toBe(false);
  });
});

describe('ComposerContainer', () => {
  beforeEach(() => {
    agentSpecState.agentSpec = { model: { type: 'fixed', name: 'test/model' }, config: { sandbox: { enabled: true } } };
    agentSpecState.draftSessionId = undefined;
    toolResponsesState.pending = [];
    toolResponsesState.respond = vi.fn();
    approvalsState.pending = [];
    cancelMock.mockReset();
    cancelMock.mockResolvedValue(undefined);
    updateAgentSpecMock.mockReset();
    updateAgentSpecMock.mockImplementation((patch: Partial<AgentSpec>) => {
      agentSpecState.agentSpec = {
        ...agentSpecState.agentSpec,
        ...patch,
        model: patch.model ?? agentSpecState.agentSpec?.model ?? { type: 'fixed', name: '' },
        config: patch.config
          ? { ...agentSpecState.agentSpec?.config, ...patch.config }
          : agentSpecState.agentSpec?.config,
      };
    });
  });
  it('wraps the composer in an attachment dropzone by default', () => {
    renderComposer();
    const dropzone = document.querySelector('[data-slot="aui_composer-attachment-dropzone"]');
    expect(dropzone).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message input' })).toBeInTheDocument();
  });

  it('marks the dropzone as dragging on drag enter', () => {
    renderComposer();
    const dropzone = document.querySelector('[data-slot="aui_composer-attachment-dropzone"]');
    expect(dropzone).not.toBeNull();
    if (dropzone === null) {
      throw new Error('Expected attachment dropzone');
    }
    fireEvent.dragEnter(dropzone);
    expect(dropzone).toHaveAttribute('data-dragging', 'true');
  });

  it('keeps the caret in place when text is inserted mid-string', () => {
    renderComposer();
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });

    fireEvent.change(input, { target: { value: 'hello world' } });
    fireEvent.change(input, {
      target: { value: 'hello Xworld', selectionStart: 7, selectionEnd: 7 },
    });

    expect(input.value).toBe('hello Xworld');
    expect(input.selectionStart).toBe(7);
  });

  it('submits once on Enter and inserts a newline on Shift+Enter', async () => {
    const onNew = vi.fn(async () => {});
    renderComposer(onNew);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });

    fireEvent.change(input, { target: { value: 'hi' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(onNew).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(input.value).toBe(''));
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it('disables send when no model is selected in mutable draft', async () => {
    agentSpecState.agentSpec = { model: { type: 'fixed', name: '' } };
    const onNew = vi.fn(async () => {});
    // No ShellModeProvider → treated as requiring a client-side model (draft path).
    renderComposer(onNew);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });

    fireEvent.change(input, { target: { value: 'hi' } });
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(input.value).toBe('hi'));
    expect(onNew).not.toHaveBeenCalled();
  });

  it('allows send on named agents without a client-side model', async () => {
    agentSpecState.agentSpec = undefined;
    const onNew = vi.fn(async () => {});
    render(
      <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
        <RuntimeHarness messages={[]} onNew={onNew}>
          <ComposerBusyProvider>
            <ComposerContainer />
          </ComposerBusyProvider>
        </RuntimeHarness>
      </ShellModeProvider>,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });

    fireEvent.change(input, { target: { value: 'hi' } });
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(input.value).toBe(''));
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it('tracks message_sent when the host supplies analytics.track', async () => {
    const track = vi.fn();
    const onNew = vi.fn(async () => {});
    render(
      <AnalyticsProvider track={track}>
        <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
          <RuntimeHarness messages={[]} onNew={onNew}>
            <ComposerBusyProvider>
              <ComposerContainer />
            </ComposerBusyProvider>
          </RuntimeHarness>
        </ShellModeProvider>
      </AnalyticsProvider>,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });

    fireEvent.change(input, { target: { value: 'hi' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onNew).toHaveBeenCalledTimes(1));
    expect(track).toHaveBeenCalledWith(
      AnalyticsEvents.Message.SENT,
      expect.objectContaining({ has_text: true, agent_name: 'support' }),
    );
  });

  it('tracks attachment_picked on dropzone drop', () => {
    const track = vi.fn();
    render(
      <AnalyticsProvider track={track}>
        <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
          <RuntimeHarness messages={[]}>
            <ComposerBusyProvider>
              <ComposerContainer />
            </ComposerBusyProvider>
          </RuntimeHarness>
        </ShellModeProvider>
      </AnalyticsProvider>,
    );
    const dropzone = document.querySelector('[data-slot="aui_composer-attachment-dropzone"]');
    expect(dropzone).not.toBeNull();
    if (dropzone === null) {
      throw new Error('Expected attachment dropzone');
    }

    fireEvent.drop(dropzone, {
      dataTransfer: {
        files: [new File(['hello'], 'note.txt', { type: 'text/plain' })],
        items: {
          length: 0,
          [Symbol.iterator]: function* () {},
        },
      },
    });

    expect(track).toHaveBeenCalledWith(
      AnalyticsEvents.Attachment.PICKED,
      expect.objectContaining({ file_count: 1, agent_name: 'support' }),
    );
  });

  it('does not track attachment_picked when only a folder is dropped', () => {
    const track = vi.fn();
    render(
      <AnalyticsProvider track={track}>
        <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: 'support' }}>
          <RuntimeHarness messages={[]}>
            <ComposerBusyProvider>
              <ComposerContainer />
            </ComposerBusyProvider>
          </RuntimeHarness>
        </ShellModeProvider>
      </AnalyticsProvider>,
    );
    const dropzone = document.querySelector('[data-slot="aui_composer-attachment-dropzone"]');
    expect(dropzone).not.toBeNull();
    if (dropzone === null) {
      throw new Error('Expected attachment dropzone');
    }

    const folderItem = {
      kind: 'file',
      getAsFile: () => new File([], 'docs'),
      webkitGetAsEntry: () => ({ isDirectory: true, isFile: false, name: 'docs' }),
    };
    fireEvent.drop(dropzone, {
      dataTransfer: {
        files: [new File([], 'docs')],
        items: {
          length: 1,
          0: folderItem,
          [Symbol.iterator]: function* () {
            yield folderItem;
          },
        },
      },
    });

    expect(track).not.toHaveBeenCalledWith(AnalyticsEvents.Attachment.PICKED, expect.anything());
  });

  it('takes over a huge text paste instead of inserting it', () => {
    renderComposer();
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    const text = 'x'.repeat(PASTE_ATTACHMENT_MIN_CHARS + 1);

    expect(fireEvent.paste(input, { clipboardData: { files: [], getData: () => text } })).toBe(false);
  });

  it('leaves a text paste at the threshold to the textarea', () => {
    renderComposer();
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    const text = 'x'.repeat(PASTE_ATTACHMENT_MIN_CHARS);

    expect(fireEvent.paste(input, { clipboardData: { files: [], getData: () => text } })).toBe(true);
  });

  it('preserves consumer section overrides in draft mode', () => {
    render(
      <SlotsProvider
        overrides={{
          ComposerLeftSection: () => <div>Custom left</div>,
          ComposerRightSection: () => <div>Custom right</div>,
        }}
      >
        <ShellModeProvider
          agentConfig={{
            mode: 'AgentComposer',
            defaultAgentSpec: { model: { type: 'fixed', name: 'test/model' } },
          }}
        >
          <RuntimeHarness messages={[]}>
            <ComposerBusyProvider>
              <ComposerContainer />
            </ComposerBusyProvider>
          </RuntimeHarness>
        </ShellModeProvider>
      </SlotsProvider>,
    );

    expect(screen.getByText('Custom left')).toBeInTheDocument();
    expect(screen.getByText('Custom right')).toBeInTheDocument();
  });

  it('keeps the composer enabled under a custom action renderer', () => {
    toolResponsesState.pending = [{ toolCallId: 'tc-1', toolName: 'secret_select', args: { secrets: ['a'] } }];

    render(
      <CustomActionRenderersProvider renderers={{ secret_select: SecretSelectProbe }}>
        <RuntimeHarness messages={[]}>
          <ComposerBusyProvider>
            <ComposerContainer />
          </ComposerBusyProvider>
        </RuntimeHarness>
      </CustomActionRenderersProvider>,
    );

    expect(screen.getByRole('button', { name: 'Secret selector' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message input' })).toBeEnabled();
    expect(document.querySelector('[data-slot="aui_composer-pause"]')).toHaveAttribute('data-pause-kind', 'custom');

    fireEvent.click(screen.getByRole('button', { name: 'Secret selector' }));
    expect(toolResponsesState.respond).toHaveBeenCalledWith({
      toolCallId: 'tc-1',
      content: 'chosen-secret',
    });
  });

  it('keeps the composer enabled under the approval banner', () => {
    approvalsState.pending = [
      {
        approvalId: 'appr-1',
        threadId: 'root',
        toolName: 'call_tool',
        args: {},
        argsText: '{}',
      },
      {
        approvalId: 'appr-2',
        threadId: 'root',
        toolName: 'call_tool',
        args: {},
        argsText: '{}',
      },
    ];

    renderComposer();

    expect(screen.getByText('2 tools need your input')).toBeInTheDocument();
    expect(screen.getByText('(1/2)')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message input' })).toBeEnabled();
    expect(document.querySelector('[data-slot="aui_composer-pause"]')).toHaveAttribute('data-pause-kind', 'approval');
  });

  it('shows cancel while running with an empty composer', () => {
    render(
      <RuntimeHarness messages={[]} isRunning>
        <ComposerBusyProvider>
          <ComposerContainer />
        </ComposerBusyProvider>
      </RuntimeHarness>,
    );

    expect(screen.getByRole('textbox', { name: 'Message input' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Send message' })).not.toBeInTheDocument();
  });

  it('disables Cancel and shows Cancelling while cancel is in flight', async () => {
    let resolveCancel: (() => void) | undefined;
    cancelMock.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveCancel = resolve;
        }),
    );

    render(
      <RuntimeHarness messages={[]} isRunning>
        <ComposerBusyProvider>
          <ComposerContainer />
        </ComposerBusyProvider>
      </RuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancelling' })).toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Cancelling' }));
    expect(cancelMock).toHaveBeenCalledTimes(1);

    resolveCancel?.();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancelling' })).not.toBeInTheDocument());
  });

  it('sends while running without calling cancel', async () => {
    const onNew = vi.fn(async () => {});
    render(
      <RuntimeHarness messages={[]} isRunning onNew={onNew}>
        <ComposerBusyProvider>
          <ComposerContainer />
        </ComposerBusyProvider>
      </RuntimeHarness>,
    );

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'follow up' } });
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onNew).toHaveBeenCalledTimes(1));
    expect(cancelMock).not.toHaveBeenCalled();
  });

  it('does not cancel on empty Enter while running', () => {
    render(
      <RuntimeHarness messages={[]} isRunning>
        <ComposerBusyProvider>
          <ComposerContainer />
        </ComposerBusyProvider>
      </RuntimeHarness>,
    );

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message input' }), { key: 'Enter' });
    expect(cancelMock).not.toHaveBeenCalled();
  });

  it('blocks send with Loading environment while environments load', async () => {
    renderMutableComposer({
      listEnvironments: () => new Promise(() => {}),
    });
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Loading environment…' })).toBeDisabled();
    });
  });

  it('allows send once the draft already names a sandbox environment', async () => {
    agentSpecState.agentSpec = {
      model: { type: 'fixed', name: 'test/model' },
      config: { sandbox: { enabled: true, environmentName: 'team-base' } },
    };
    const onNew = vi.fn(async () => {});
    renderMutableComposer({ onNew });
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
    });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onNew).toHaveBeenCalledTimes(1));
  });

  it('allows send when the environments list fails', async () => {
    const onNew = vi.fn(async () => {});
    renderMutableComposer({
      onNew,
      listEnvironments: async () => {
        throw new Error('list failed');
      },
    });
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
    });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onNew).toHaveBeenCalledTimes(1));
  });

  it('allows send when the tenant has no default sandbox', async () => {
    const onNew = vi.fn(async () => {});
    renderMutableComposer({
      onNew,
      listEnvironments: async () => ({
        data: [{ ...defaultSandboxEnv, isDefault: false, name: 'python-data', id: 'e2' }],
      }),
    });
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
    });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onNew).toHaveBeenCalledTimes(1));
  });

  it('blocks send while capabilities load even when a model is already named', async () => {
    renderMutableComposer({
      getCapabilities: () => new Promise(() => undefined),
    });
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Loading capabilities…' })).toBeDisabled();
    });
  });

  it('keeps send blocked on a new draft until capability defaults land on the spec', async () => {
    agentSpecState.agentSpec = { model: { type: 'fixed', name: 'test/model' } };
    const { rerenderComposer } = renderMutableComposer({
      getCapabilities: async () => ({
        data: {
          sandbox: { enabled: true, environments: { enabled: true } },
          skill: { enabled: true },
          autoModelRouting: { status: 'disabled' },
          sessionSharing: { granularity: 'tenant' },
          webSearch: { enabled: true },
        },
      }),
    });
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Loading capabilities…' })).toBeDisabled();
    });

    agentSpecState.agentSpec = {
      model: { type: 'fixed', name: 'test/model' },
      config: { sandbox: { enabled: true, environmentName: 'team-base' }, webSearch: { enabled: true } },
    };
    rerenderComposer();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
    });
  });

  it('allows send while editing a saved agent whose stored spec skipped New Agent defaults', async () => {
    agentSpecState.agentSpec = {
      model: { type: 'fixed', name: 'test/model' },
      config: { sandbox: { enabled: true, environmentName: 'team-base' } },
    };

    function BindSavedAgent() {
      const shell = useShellMode();
      const selectLibraryAgent = shell.selectLibraryAgent;
      useEffect(() => {
        selectLibraryAgent({
          isMutable: true,
          isCreateAgent: true,
          agentId: 'saved-agent',
          agentName: 'saved-agent',
          agentSpec: agentSpecState.agentSpec,
        });
      }, [selectLibraryAgent]);
      return null;
    }

    const server = createMockAgentUIServer({
      getCapabilities: async () => ({
        data: {
          sandbox: { enabled: true, environments: { enabled: true } },
          skill: { enabled: true },
          autoModelRouting: { status: 'disabled' },
          sessionSharing: { granularity: 'tenant' },
          webSearch: { enabled: true },
          memory: { enabled: true },
        },
      }),
      sandboxEnvironments: createMockSandboxEnvironmentServer({
        listEnvironments: async () => ({ data: [defaultSandboxEnv] }),
      }),
    });

    render(
      <ServerProvider server={server}>
        <ShellModeProvider
          agentConfig={{
            mode: 'AgentComposer',
            defaultAgentSpec: { model: { type: 'fixed', name: 'test/model' } },
          }}
        >
          <BindSavedAgent />
          <RuntimeHarness messages={[]}>
            <ComposerBusyProvider>
              <ComposerContainer />
            </ComposerBusyProvider>
          </RuntimeHarness>
        </ShellModeProvider>
      </ServerProvider>,
    );

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
    });
  });

  it('allows send when seeded capabilities keep an unstored web-search off', async () => {
    agentSpecState.agentSpec = {
      model: { type: 'fixed', name: 'test/model' },
      config: { sandbox: { enabled: true, environmentName: 'team-base' }, webSearch: { enabled: false } },
    };
    const capabilities = {
      sandbox: { enabled: true, environments: { enabled: true } },
      skill: { enabled: true },
      autoModelRouting: { status: 'disabled' as const },
      sessionSharing: { granularity: 'tenant' as const },
      webSearch: { enabled: true },
    };
    const server = createMockAgentUIServer({
      getCapabilities: async () => ({ data: capabilities }),
      sandboxEnvironments: createMockSandboxEnvironmentServer({
        listEnvironments: async () => ({ data: [defaultSandboxEnv] }),
      }),
    });

    render(
      <ServerProvider server={server} capabilities={capabilities}>
        <ShellModeProvider
          agentConfig={{
            mode: 'AgentComposer',
            defaultAgentSpec: { model: { type: 'fixed', name: 'test/model' } },
          }}
        >
          <RuntimeHarness messages={[]}>
            <ComposerBusyProvider>
              <ComposerContainer />
            </ComposerBusyProvider>
          </RuntimeHarness>
        </ShellModeProvider>
      </ServerProvider>,
    );

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
    });
  });

  it('allows send on a stored chat while capabilities are still loading', async () => {
    agentSpecState.draftSessionId = 'session-old';
    renderMutableComposer({
      getCapabilities: () => new Promise(() => undefined),
    });
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
    });
  });

  it('blocks send with Loading models while the catalog loads', async () => {
    agentSpecState.agentSpec = { model: { type: 'fixed', name: '' } };
    renderMutableComposer({
      listEnvironments: async () => ({ data: [defaultSandboxEnv] }),
    });
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Loading models…' })).toBeDisabled();
    });
  });

  it('blocks send on a stored chat whose model left the catalog without rewriting it', async () => {
    agentSpecState.draftSessionId = 'session-old';
    agentSpecState.agentSpec = {
      model: {
        type: 'fixed',
        name: 'adfadfv/global.anthropic.claude-opus-4-5-20251101-v1-0',
        params: { reasoningEffort: 'low' },
      },
    };
    const server = createMockAgentUIServer({
      getModels: async () => [
        {
          id: 'fable',
          name: 'tfy-ai-anthropic/claude-fable-5-2',
          provider: { name: 'Anthropic' },
          properties: { reasoningEfforts: ['low', 'medium'] },
        },
      ],
      sandboxEnvironments: createMockSandboxEnvironmentServer({
        listEnvironments: async () => ({ data: [defaultSandboxEnv] }),
      }),
    });

    render(
      <ServerProvider server={server}>
        <ShellModeProvider
          agentConfig={{
            mode: 'AgentComposer',
            defaultAgentSpec: { model: { type: 'fixed', name: 'test/model' } },
          }}
        >
          <RuntimeHarness messages={[]}>
            <ComposerBusyProvider>
              <ComposerContainer />
            </ComposerBusyProvider>
          </RuntimeHarness>
        </ShellModeProvider>
      </ServerProvider>,
    );

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Select an available model' })).toBeDisabled();
    });
    expect(updateAgentSpecMock).not.toHaveBeenCalled();
  });

  it('blocks send on a stored chat whose model left the catalog while skills are still loading', async () => {
    agentSpecState.draftSessionId = 'session-old';
    agentSpecState.agentSpec = {
      model: { type: 'fixed', name: 'adfadfv/retired-model' },
    };
    const server = createMockAgentUIServer({
      getModels: async () => [
        {
          id: 'fable',
          name: 'tfy-ai-anthropic/claude-fable-5-2',
          provider: { name: 'Anthropic' },
          properties: { reasoningEfforts: [] },
        },
      ],
      getSkills: () => new Promise<never>(() => undefined),
      sandboxEnvironments: createMockSandboxEnvironmentServer({
        listEnvironments: async () => ({ data: [defaultSandboxEnv] }),
      }),
    });

    render(
      <ServerProvider server={server}>
        <ShellModeProvider
          agentConfig={{
            mode: 'AgentComposer',
            defaultAgentSpec: { model: { type: 'fixed', name: 'test/model' } },
          }}
        >
          <RuntimeHarness messages={[]}>
            <ComposerBusyProvider>
              <ComposerContainer />
            </ComposerBusyProvider>
          </RuntimeHarness>
        </ShellModeProvider>
      </ServerProvider>,
    );

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message input' });
    fireEvent.change(input, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Select an available model' })).toBeDisabled();
    });
    expect(updateAgentSpecMock).not.toHaveBeenCalled();
  });
});
