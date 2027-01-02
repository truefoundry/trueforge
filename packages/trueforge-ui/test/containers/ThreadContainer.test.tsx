// @vitest-environment jsdom
import type { ThreadMessageLike } from '@assistant-ui/react';
import { render, screen, waitFor } from '@testing-library/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isNewChatView, ThreadContainer } from '@/containers/ThreadContainer.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import { stubElementLayout } from '../stubElementLayout.js';
import { RuntimeHarness } from './RuntimeHarness.js';

function EditAgentBootstrap({ children }: { children: ReactNode }) {
  const shell = useShellMode();
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    shell.selectLibraryAgent({
      isMutable: true,
      agentId: 'writer',
      agentName: 'writer',
      agentSpec: { model: { type: 'fixed', name: 'openai-main/gpt-4.1' } },
    });
  }, [shell]);
  return children;
}

function renderThread(
  messages: ThreadMessageLike[],
  options?: { isLoading?: boolean; composer?: React.ReactNode; agentName?: string; editAgent?: boolean },
) {
  const thread = (
    <RuntimeHarness messages={messages} isLoading={options?.isLoading}>
      <ThreadContainer composer={options?.composer} />
    </RuntimeHarness>
  );
  if (options?.editAgent) {
    return render(
      <ShellModeProvider agentConfig={{ mode: 'AgentLibraryWithComposer' }}>
        <EditAgentBootstrap>{thread}</EditAgentBootstrap>
      </ShellModeProvider>,
    );
  }
  return render(
    options?.agentName != null ? (
      <ShellModeProvider agentConfig={{ mode: 'SingleAgent', name: options.agentName }}>{thread}</ShellModeProvider>
    ) : (
      thread
    ),
  );
}

function emptyThreadState(
  overrides: {
    isLoading?: boolean;
    threadsIsLoading?: boolean;
    remoteId?: string | undefined;
  } = {},
) {
  return {
    thread: {
      messages: [],
      isLoading: overrides.isLoading ?? false,
    },
    threads: {
      isLoading: overrides.threadsIsLoading ?? false,
    },
    threadListItem: {
      remoteId: overrides.remoteId,
    },
  };
}

describe('isNewChatView', () => {
  it('is true for a brand-new empty thread with no session', () => {
    expect(isNewChatView(emptyThreadState())).toBe(true);
  });

  it('is false while an established session briefly has zero messages (first-turn edit/retry rewind)', () => {
    expect(isNewChatView(emptyThreadState({ remoteId: 'sess-1' }))).toBe(false);
  });

  it('is false while thread history is loading (and threads list is idle)', () => {
    expect(isNewChatView(emptyThreadState({ isLoading: true }))).toBe(false);
  });
});

describe('ThreadContainer', () => {
  it('renders the welcome screen for a new, empty thread', () => {
    renderThread([]);
    expect(screen.getByText('How can I help you today?')).toBeInTheDocument();
  });

  it('shows the agent name on the empty named-agent welcome screen', () => {
    renderThread([], { agentName: 'support-agent' });
    expect(screen.getByText('support-agent')).toBeInTheDocument();
    expect(screen.queryByText('How can I help you today?')).not.toBeInTheDocument();
  });

  it('shows the agent name on the empty Edit-agent welcome screen', async () => {
    renderThread([], { editAgent: true });
    await waitFor(() => {
      expect(screen.getByText('writer')).toBeInTheDocument();
    });
    expect(screen.queryByText('How can I help you today?')).not.toBeInTheDocument();
  });

  it('renders the loading skeleton while thread history is loading', () => {
    renderThread([], { isLoading: true });
    expect(screen.getByRole('status', { name: 'Loading conversation' })).toBeInTheDocument();
    expect(screen.queryByText('How can I help you today?')).not.toBeInTheDocument();
  });

  it('renders the message list once loaded and non-empty', () => {
    renderThread([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello there' },
    ]);
    expect(screen.getByText('hello there')).toBeInTheDocument();
    expect(screen.queryByText('How can I help you today?')).not.toBeInTheDocument();
  });

  it('renders the supplied composer slot', () => {
    renderThread([{ role: 'user', content: 'hi' }], {
      composer: <div data-testid="composer-slot" />,
    });
    expect(screen.getByTestId('composer-slot')).toBeInTheDocument();
  });

  it('centers the composer in the viewport on an empty thread', () => {
    renderThread([], { composer: <div data-testid="composer-slot" /> });
    const composer = screen.getByTestId('composer-slot');
    expect(composer).toBeInTheDocument();
    expect(composer.closest('[data-slot="aui_thread-viewport"]')).not.toBeNull();
    expect(composer.closest('[data-slot="aui_thread-composer"]')).toBeNull();
  });

  it('keeps the empty chat at 44rem and widens to 48rem once a message is sent', () => {
    const { unmount } = renderThread([], { composer: <div data-testid="composer-slot" /> });
    expect(document.querySelector('.aui-thread-root')).toHaveStyle({ '--thread-max-width': '44rem' });
    unmount();

    renderThread([{ role: 'user', content: 'hi' }], { composer: <div data-testid="composer-slot" /> });
    expect(document.querySelector('.aui-thread-root')).toHaveStyle({ '--thread-max-width': '48rem' });
  });

  it('omits the composer while a session-less thread is loading', () => {
    renderThread([], { isLoading: true, composer: <div data-testid="composer-slot" /> });
    expect(screen.queryByTestId('composer-slot')).not.toBeInTheDocument();
  });

  describe('long conversations', () => {
    function buildMessages(count: number): ThreadMessageLike[] {
      return Array.from({ length: count }, (_, index) => ({
        id: `msg-${index}`,
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `message body ${index}`,
      }));
    }

    let restoreLayout: () => void;

    beforeEach(() => {
      restoreLayout = stubElementLayout({ viewportHeight: 600, rowHeight: 120 });
    });

    afterEach(() => {
      restoreLayout();
    });

    it('windows long multi-message threads by row', async () => {
      renderThread(buildMessages(300));

      expect(await screen.findByText('message body 0')).toBeInTheDocument();
      expect(screen.queryByText('message body 150')).not.toBeInTheDocument();
      expect(document.querySelectorAll('[data-slot="virtual-list"] [data-index]').length).toBeLessThan(30);
    });

    it('windows tool calls inside a single running assistant message by row', async () => {
      const toolCalls = Array.from({ length: 80 }, (_, index) => ({
        type: 'tool-call' as const,
        toolCallId: `tc-${index}`,
        toolName: `tool_${index}`,
        args: {},
        argsText: '{}',
      }));
      renderThread([
        { id: 'user-1', role: 'user', content: 'implement feature and open PR' },
        {
          id: 'asst-1',
          role: 'assistant',
          status: { type: 'running' },
          content: toolCalls,
        },
      ]);

      expect(await screen.findByText('implement feature and open PR')).toBeInTheDocument();
      expect(screen.getByText('Agent steps')).toBeInTheDocument();
      expect(document.querySelectorAll('[data-slot="virtual-list"] [data-index]').length).toBeLessThan(30);
    });
  });
});
