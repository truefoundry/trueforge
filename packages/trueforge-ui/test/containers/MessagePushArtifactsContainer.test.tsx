// @vitest-environment jsdom
import { ThreadPrimitive, type ThreadMessageLike } from '@assistant-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MessagePushArtifactsContainer } from '@/containers/MessagePushArtifactsContainer.js';
import { SessionArtifactsLiveRunTracker } from '@/containers/SessionArtifactsLiveRunTracker.js';
import {
  SessionArtifactsPanelProvider,
  useOptionalSessionArtifactsPanel,
} from '@/containers/SessionArtifactsPanelContext.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';

import { createMockAgentUIServer } from '../server/mockServer.js';
import { RuntimeHarness } from './RuntimeHarness.js';

function pushResult(artifactId: string, name: string) {
  return { artifact_id: artifactId, name, url: `/artifacts/${artifactId}` };
}

function runningAssistant(content: ThreadMessageLike['content']): ThreadMessageLike {
  return {
    id: 'asst-1',
    role: 'assistant',
    content,
    status: { type: 'running' },
  };
}

function savedPush(toolCallId: string, artifactId: string, name: string): ThreadMessageLike['content'] {
  return [
    {
      type: 'tool-call',
      toolCallId,
      toolName: 'push_artifact',
      args: {},
      result: pushResult(artifactId, name),
    },
  ];
}

function runningPush(toolCallId: string): ThreadMessageLike['content'] {
  return [{ type: 'tool-call', toolCallId, toolName: 'push_artifact', args: {} }];
}

function PanelProbe() {
  const panel = useOptionalSessionArtifactsPanel();
  const open = panel?.open === true;
  function handleClose() {
    panel?.setOpen(false);
  }
  return (
    <>
      <output aria-label="Panel open">{open ? 'open' : 'closed'}</output>
      <button type="button" onClick={handleClose}>
        Close panel
      </button>
    </>
  );
}

function Harness({
  messages,
  isRunning,
  withTracker = true,
}: {
  messages: ThreadMessageLike[];
  isRunning?: boolean;
  withTracker?: boolean;
}) {
  return (
    <SlotsProvider>
      <ServerProvider server={createMockAgentUIServer()}>
        <SessionArtifactsPanelProvider>
          <RuntimeHarness messages={messages} isRunning={isRunning}>
            {withTracker ? <SessionArtifactsLiveRunTracker /> : null}
            <PanelProbe />
            <ThreadPrimitive.Messages>{() => <MessagePushArtifactsContainer />}</ThreadPrimitive.Messages>
          </RuntimeHarness>
        </SessionArtifactsPanelProvider>
      </ServerProvider>
    </SlotsProvider>
  );
}

describe('MessagePushArtifactsContainer', () => {
  it('does not reopen a closed panel when the thread view remounts during the same live turn', async () => {
    const messages = [runningAssistant(savedPush('push-1', 'art-1', 'notes.md'))];
    const view = render(<Harness messages={messages} isRunning />);
    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));

    view.rerender(<Harness messages={messages} isRunning withTracker={false} />);
    view.rerender(<Harness messages={messages} isRunning />);

    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');
    });
  });

  it('renders cards without touching panel state when no tracker is mounted (session detail)', () => {
    render(
      <Harness withTracker={false} messages={[runningAssistant(savedPush('push-1', 'art-1', 'notes.md'))]} isRunning />,
    );

    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');
    expect(screen.getByTestId('aui-message-push-artifacts')).toBeInTheDocument();
  });

  it('opens the artifacts panel when a live turn saves a push_artifact', async () => {
    const view = render(<Harness messages={[runningAssistant([])]} isRunning />);

    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');

    view.rerender(<Harness messages={[runningAssistant(savedPush('push-1', 'art-1', 'notes.md'))]} isRunning />);

    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
    });
  });

  it('opens the artifacts panel when a live message first appears with a saved push_artifact', async () => {
    render(<Harness messages={[runningAssistant(savedPush('push-1', 'art-1', 'notes.md'))]} isRunning />);

    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
    });
  });

  it('opens the artifacts panel when a live turn saves a push_artifact in the same update that ends the run', async () => {
    const view = render(<Harness messages={[runningAssistant([])]} isRunning />);
    view.rerender(
      <Harness
        messages={[
          {
            id: 'asst-1',
            role: 'assistant',
            content: savedPush('push-1', 'art-1', 'notes.md'),
            status: { type: 'complete', reason: 'stop' },
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
    });
  });

  it('opens the artifacts panel when a live thread saves a push_artifact as the message completes', async () => {
    render(
      <Harness
        isRunning
        messages={[
          {
            id: 'asst-1',
            role: 'assistant',
            content: savedPush('push-1', 'art-1', 'notes.md'),
            status: { type: 'complete', reason: 'stop' },
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
    });
  });

  it('does not open the artifacts panel when mounting a completed history message', () => {
    render(
      <Harness
        messages={[
          {
            id: 'asst-1',
            role: 'assistant',
            content: savedPush('push-1', 'art-1', 'notes.md'),
            status: { type: 'complete', reason: 'stop' },
          },
        ]}
      />,
    );

    expect(screen.getByTestId('aui-message-push-artifacts')).toBeInTheDocument();
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');
  });

  it('does not open the artifacts panel when an older completed message mounts during a later run', () => {
    render(
      <Harness
        isRunning
        messages={[
          {
            id: 'asst-old',
            role: 'assistant',
            content: savedPush('push-old', 'art-old', 'notes.md'),
            status: { type: 'complete', reason: 'stop' },
          },
          { id: 'user-2', role: 'user', content: 'try again' },
          runningAssistant([]),
        ]}
      />,
    );

    expect(screen.getByTestId('aui-message-push-artifacts')).toBeInTheDocument();
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');
  });

  it('does not reopen after the user closes the panel while the same live save is still on the message', async () => {
    const view = render(<Harness messages={[runningAssistant([])]} isRunning />);
    view.rerender(<Harness messages={[runningAssistant(savedPush('push-1', 'art-1', 'notes.md'))]} isRunning />);
    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');

    view.rerender(<Harness messages={[runningAssistant(savedPush('push-1', 'art-1', 'notes.md'))]} isRunning />);
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');
  });

  it('opens the artifacts panel again when a retried last turn saves a new push_artifact on the same assistant slot', async () => {
    const view = render(<Harness messages={[runningAssistant([])]} isRunning />);
    view.rerender(<Harness messages={[runningAssistant(savedPush('push-1', 'art-1', 'notes.md'))]} isRunning />);
    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');

    // Try again rewinds this assistant message in place, then the retried run saves a new push.
    view.rerender(<Harness messages={[runningAssistant(runningPush('push-2'))]} isRunning />);
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');

    view.rerender(<Harness messages={[runningAssistant(savedPush('push-2', 'art-2', 'report.md'))]} isRunning />);
    await waitFor(() => {
      expect(screen.getByText('report.md')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
  });

  it('opens the artifacts panel when a retried turn remounts already complete with a new save', async () => {
    const user = { id: 'user-1', role: 'user' as const, content: 'save a file' };
    const view = render(<Harness messages={[user, runningAssistant([])]} isRunning />);
    view.rerender(<Harness messages={[user, runningAssistant(savedPush('push-1', 'art-1', 'notes.md'))]} isRunning />);
    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');

    // Retry rewinds the last assistant away. Dropping the running flag avoids the optimistic assistant
    // placeholder, which would reuse the same index slot instead of remounting.
    view.rerender(<Harness messages={[user]} />);
    await waitFor(() => {
      expect(screen.queryByTestId('aui-message-push-artifacts')).not.toBeInTheDocument();
    });
    view.rerender(
      <Harness
        messages={[
          user,
          {
            id: 'asst-2',
            role: 'assistant',
            content: savedPush('push-2', 'art-2', 'report.md'),
            status: { type: 'complete', reason: 'stop' },
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('report.md')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
  });

  it('does not reopen when history paging remounts the last assistant after a live save', async () => {
    const user2 = { id: 'user-2', role: 'user' as const, content: 'save a report' };
    const view = render(
      <Harness
        isRunning
        messages={[
          user2,
          {
            id: 'asst-2',
            role: 'assistant',
            content: [],
            status: { type: 'running' },
          },
        ]}
      />,
    );
    view.rerender(
      <Harness
        isRunning
        messages={[
          user2,
          {
            id: 'asst-2',
            role: 'assistant',
            content: savedPush('push-2', 'art-2', 'report.md'),
            status: { type: 'complete', reason: 'stop' },
          },
        ]}
      />,
    );
    await waitFor(() => {
      expect(screen.getByLabelText('Panel open')).toHaveTextContent('open');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');

    // Older history prepends shift index keys, so the last assistant remounts with the same save.
    view.rerender(
      <Harness
        messages={[
          { id: 'user-1', role: 'user', content: 'save notes' },
          {
            id: 'asst-1',
            role: 'assistant',
            content: savedPush('push-1', 'art-1', 'notes.md'),
            status: { type: 'complete', reason: 'stop' },
          },
          user2,
          {
            id: 'asst-2',
            role: 'assistant',
            content: savedPush('push-2', 'art-2', 'report.md'),
            status: { type: 'complete', reason: 'stop' },
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('notes.md')).toBeInTheDocument();
      expect(screen.getByText('report.md')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Panel open')).toHaveTextContent('closed');
  });
});
