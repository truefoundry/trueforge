// @vitest-environment jsdom
import { ThreadPrimitive, type AppendMessage } from '@assistant-ui/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AnalyticsProvider } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { AssistantMessageContainer } from '@/containers/AssistantMessageContainer.js';
import { SessionReplayContext } from '@/containers/sessionReplayContext.js';
import { FilePreviewProvider, useFilePreview } from '@/filePreview/FilePreviewContext.js';
import { ActiveSessionPermissionsProvider } from '@/hooks/useResourcePermissions.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { Artifact, ListPermissionsResponse } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { triggerBrowserDownload } from '@/utils/triggerBrowserDownload.js';

import { createMockAgentUIServer, createMockArtifactServer } from '../server/mockServer.js';
import { RuntimeHarness } from './RuntimeHarness.js';

vi.mock('@/utils/triggerBrowserDownload.js', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/triggerBrowserDownload.js')>()),
  triggerBrowserDownload: vi.fn(),
}));

const subject = { subjectId: 'user-1', subjectType: 'user', subjectDisplayName: 'alice' };

function sampleArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: 'art-1',
    name: 'notes.txt',
    createdBySubject: subject,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-02T00:00:00.000Z',
    filesMetadata: { isDir: false, sizeBytes: 12, entryPoint: 'notes.txt' },
    ...overrides,
  };
}

function PreviewProbe() {
  const { target } = useFilePreview();
  return <output aria-label="Preview target">{target?.name ?? 'none'}</output>;
}

function renderPushArtifact({
  result,
  artifacts,
  track,
  onNew,
  replay = false,
  isRunning = false,
  path = '/opt/tf/outputs/basic-html/index.html',
  entryPoint,
  canManage = true,
}: {
  result: unknown;
  artifacts?: ReturnType<typeof createMockArtifactServer>;
  track?: (eventName: string, data?: Record<string, string | number | boolean | undefined>) => void;
  onNew?: (message: AppendMessage) => Promise<void>;
  replay?: boolean;
  isRunning?: boolean;
  path?: string;
  entryPoint?: string;
  canManage?: boolean;
}) {
  const server = createMockAgentUIServer({
    ...(artifacts === undefined ? {} : { artifacts }),
    ...(canManage
      ? {}
      : {
          permissions: {
            listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
              data: { type: 'session', permissions: { 'session-1': [] } },
            })),
          },
        }),
  });
  const tree = (
    <SessionReplayContext.Provider value={replay}>
      <FilePreviewProvider>
        <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
        <PreviewProbe />
      </FilePreviewProvider>
    </SessionReplayContext.Provider>
  );
  return render(
    <SlotsProvider>
      <AnalyticsProvider {...(track === undefined ? {} : { track })}>
        <ServerProvider server={server}>
          <RuntimeHarness
            isRunning={isRunning}
            {...(onNew === undefined ? {} : { onNew })}
            messages={[
              {
                role: 'assistant',
                content: [
                  {
                    type: 'tool-call',
                    toolCallId: 'push-1',
                    toolName: 'push_artifact',
                    args: entryPoint === undefined ? { path } : { path, entry_point: entryPoint },
                    result,
                  },
                ],
              },
            ]}
          >
            {canManage ? (
              tree
            ) : (
              <ActiveSessionPermissionsProvider sessionId="session-1">{tree}</ActiveSessionPermissionsProvider>
            )}
          </RuntimeHarness>
        </ServerProvider>
      </AnalyticsProvider>
    </SlotsProvider>,
  );
}

describe('PushArtifactResultContainer', () => {
  it('keeps the running push_artifact tool call and shows no preview yet', () => {
    render(
      <SlotsProvider>
        <RuntimeHarness
          isRunning
          messages={[
            {
              role: 'assistant',
              content: [{ type: 'tool-call', toolCallId: 'push-1', toolName: 'push_artifact', args: {} }],
            },
          ]}
        >
          <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
        </RuntimeHarness>
      </SlotsProvider>,
    );

    expect(screen.getByText('push_artifact')).toBeInTheDocument();
    expect(screen.queryByTestId('aui-message-push-artifacts')).not.toBeInTheDocument();
  });

  it('renders the preview card in addition to the push_artifact tool call', async () => {
    const artifact = sampleArtifact();
    const getArtifact = vi.fn(async () => artifact);
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name, url: `/artifacts/${artifact.id}` },
      artifacts: createMockArtifactServer({ getArtifact }),
    });

    await waitFor(() => {
      expect(screen.getByTestId('aui-push-artifact-result')).toBeInTheDocument();
    });
    expect(screen.getByText(artifact.name)).toBeInTheDocument();
    // The tool call itself is untouched and still renders as a normal step.
    expect(screen.getByText('push_artifact')).toBeInTheDocument();
    expect(getArtifact).toHaveBeenCalledWith({ id: artifact.id });
  });

  it('places the preview after final text, outside Agent steps', async () => {
    const artifact = sampleArtifact({ name: 'Dummy PDF' });
    const getArtifact = vi.fn(async () => artifact);
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer({ getArtifact }),
    });

    render(
      <SlotsProvider>
        <ServerProvider server={server}>
          <RuntimeHarness
            messages={[
              {
                role: 'assistant',
                content: [
                  {
                    type: 'tool-call',
                    toolCallId: 'sandbox-1',
                    toolName: 'sandbox_exec',
                    args: {},
                    argsText: JSON.stringify({ command: 'ls', intent: 'list' }),
                    result: { response: { exitCode: 0, result: 'ok' } },
                  },
                  {
                    type: 'tool-call',
                    toolCallId: 'push-1',
                    toolName: 'push_artifact',
                    args: {},
                    result: { artifact_id: artifact.id, name: artifact.name },
                  },
                  {
                    type: 'text',
                    text: `The PDF is saved as an artifact named '${artifact.name}'.`,
                  },
                ],
              },
            ]}
          >
            <FilePreviewProvider>
              <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
            </FilePreviewProvider>
          </RuntimeHarness>
        </ServerProvider>
      </SlotsProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('aui-push-artifact-result')).toBeInTheDocument();
    });

    const agentSteps = screen.getByRole('button', { name: /Agent steps/i }).closest('.aui-agent-steps-card');
    expect(agentSteps).not.toBeNull();
    expect(agentSteps).not.toContainElement(screen.getByTestId('aui-push-artifact-result'));
    expect(screen.getByTestId('aui-message-push-artifacts')).toContainElement(
      screen.getByTestId('aui-push-artifact-result'),
    );
    expect(screen.getByText(`The PDF is saved as an artifact named '${artifact.name}'.`)).toBeInTheDocument();
    // push_artifact stays a counted step alongside sandbox_exec; only its preview moves out.
    expect(screen.getByRole('button', { name: /Agent steps/i })).toHaveTextContent('2 tool calls');
  });

  it('skips the sandbox_artifacts block when the same message already previews a pushed artifact', async () => {
    const artifact = sampleArtifact({
      name: 'report.pdf',
      filesMetadata: { isDir: false, sizeBytes: 12, entryPoint: 'report.pdf' },
    });
    const fence = '```sandbox_artifacts\n[report.pdf](/tmp/report.pdf)\n```';
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer({ getArtifact: async () => artifact }),
    });

    render(
      <SlotsProvider>
        <ServerProvider server={server}>
          <RuntimeHarness
            messages={[
              {
                role: 'assistant',
                content: [
                  {
                    type: 'tool-call',
                    toolCallId: 'push-1',
                    toolName: 'push_artifact',
                    args: {},
                    result: { artifact_id: artifact.id, name: artifact.name },
                  },
                  { type: 'text', text: `Files ready:\n\n${fence}` },
                ],
              },
            ]}
          >
            <FilePreviewProvider>
              <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
            </FilePreviewProvider>
          </RuntimeHarness>
        </ServerProvider>
      </SlotsProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('aui-push-artifact-result')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('aui-sandbox-artifacts')).not.toBeInTheDocument();
    expect(screen.getByText('Files ready:')).toBeInTheDocument();
  });

  it('keeps the sandbox_artifacts block when push preview is unavailable without an artifact server', async () => {
    const fence = '```sandbox_artifacts\n[report.pdf](/tmp/report.pdf)\n```';
    const server = createMockAgentUIServer({});

    render(
      <SlotsProvider>
        <ServerProvider server={server}>
          <RuntimeHarness
            messages={[
              {
                role: 'assistant',
                content: [
                  {
                    type: 'tool-call',
                    toolCallId: 'push-1',
                    toolName: 'push_artifact',
                    args: {},
                    result: { artifact_id: 'art-1', name: 'report.pdf' },
                  },
                  { type: 'text', text: `Files ready:\n\n${fence}` },
                ],
              },
            ]}
          >
            <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
          </RuntimeHarness>
        </ServerProvider>
      </SlotsProvider>,
    );

    // Coverage reports unavailable after mount, then markdown restores the sandbox fence.
    await waitFor(() => {
      expect(screen.getByTestId('aui-push-artifact-result')).toBeInTheDocument();
      expect(screen.getByTestId('aui-sandbox-artifacts')).toBeInTheDocument();
    });
  });

  it('keeps the sandbox_artifacts block when getArtifact fails for the pushed id', async () => {
    const fence = '```sandbox_artifacts\n[report.pdf](/tmp/report.pdf)\n```';
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer({
        getArtifact: async () => {
          throw new Error('not found');
        },
      }),
    });

    render(
      <SlotsProvider>
        <ServerProvider server={server}>
          <RuntimeHarness
            messages={[
              {
                role: 'assistant',
                content: [
                  {
                    type: 'tool-call',
                    toolCallId: 'push-1',
                    toolName: 'push_artifact',
                    args: {},
                    result: { artifact_id: 'art-1', name: 'report.pdf' },
                  },
                  { type: 'text', text: `Files ready:\n\n${fence}` },
                ],
              },
            ]}
          >
            <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
          </RuntimeHarness>
        </ServerProvider>
      </SlotsProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('aui-push-artifact-result')).toBeInTheDocument();
      expect(screen.getByTestId('aui-sandbox-artifacts')).toBeInTheDocument();
    });
  });

  it('shows the API error as the tooltip when getArtifact fails', async () => {
    const fence = '```sandbox_artifacts\n[report.pdf](/tmp/report.pdf)\n```';
    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer({
        getArtifact: async () => {
          throw new Error('Artifact not found: art-1');
        },
      }),
    });

    render(
      <SlotsProvider>
        <ServerProvider server={server}>
          <RuntimeHarness
            messages={[
              {
                role: 'assistant',
                content: [
                  {
                    type: 'tool-call',
                    toolCallId: 'push-1',
                    toolName: 'push_artifact',
                    args: {},
                    result: { artifact_id: 'art-1', name: 'report.pdf' },
                  },
                  { type: 'text', text: `Files ready:\n\n${fence}` },
                ],
              },
            ]}
          >
            <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
          </RuntimeHarness>
        </ServerProvider>
      </SlotsProvider>,
    );

    const chip = await screen.findByTestId('aui-push-artifact-result');
    fireEvent.mouseEnter(within(chip).getByText('report.pdf'));
    expect(await screen.findByText('Artifact not found: art-1')).toBeInTheDocument();
    expect(screen.queryByText('Artifact preview is unavailable')).not.toBeInTheDocument();
  });

  it('opens FilePreview through artifactPreviewTarget on chip click', async () => {
    const artifact = sampleArtifact();
    const track = vi.fn();
    const getArtifact = vi.fn(async () => artifact);
    const readArtifactFile = vi.fn(async () => new Blob(['hello']));
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({ getArtifact, readArtifactFile }),
      track,
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: `Preview ${artifact.name}` })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: `Preview ${artifact.name}` }));

    await waitFor(() => {
      expect(screen.getByLabelText('Preview target')).toHaveTextContent(artifact.name);
    });
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Artifact.CHAT_PREVIEW_OPENED, {
      artifact_id: artifact.id,
    });
  });

  it('downloads the artifact entry file', async () => {
    const artifact = sampleArtifact();
    const blob = new Blob(['hello']);
    const readArtifactFile = vi.fn(async () => blob);

    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile,
      }),
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: `Download ${artifact.name}` })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: `Download ${artifact.name}` }));

    await waitFor(() => {
      expect(readArtifactFile).toHaveBeenCalledWith({ id: artifact.id });
    });
    expect(triggerBrowserDownload).toHaveBeenCalledWith(blob, artifact.name);
  });

  it('hides download for a folder artifact', async () => {
    const artifact = sampleArtifact({
      name: 'site',
      filesMetadata: { isDir: true, sizeBytes: 10, entryPoint: 'index.html' },
    });

    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['<p>hi</p>'], { type: 'text/html' }),
      }),
    });

    await waitFor(() => {
      expect(screen.getByTestId('aui-push-artifact-result')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: `Download ${artifact.name}` })).not.toBeInTheDocument();
  });

  it('sends the sandbox path prompt when the save button is pressed', async () => {
    const artifact = sampleArtifact({
      name: 'chart.png',
      filesMetadata: { isDir: false, sizeBytes: 12, entryPoint: 'chart.png' },
    });
    const onNew = vi.fn(async (_message: AppendMessage) => {});
    const track = vi.fn();
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['png'], { type: 'image/png' }),
      }),
      track,
      onNew,
    });

    fireEvent.click(await screen.findByRole('button', { name: `Save ${artifact.name}` }));

    await waitFor(() => {
      expect(onNew).toHaveBeenCalledOnce();
    });
    expect(screen.getByLabelText('Preview target')).toHaveTextContent('none');
    expect(onNew.mock.calls[0]?.[0].content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: 'Push the sandbox file /opt/tf/outputs/basic-html/index.html to artifacts as a new artifact',
      }),
    ]);
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Artifact.SAVE_REQUESTED, { artifact_id: artifact.id });
  });

  it('saves an html artifact card without using the enlarge button', async () => {
    const artifact = sampleArtifact({
      name: 'dashboard.html',
      filesMetadata: { isDir: false, sizeBytes: 20, entryPoint: 'dashboard.html' },
    });
    const onNew = vi.fn(async () => {});
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['<h1>Hi</h1>'], { type: 'text/html' }),
      }),
      onNew,
    });

    expect(await screen.findByRole('button', { name: `Save ${artifact.name}` })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Enlarge ${artifact.name}` })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `Save ${artifact.name}` }));
    await waitFor(() => {
      expect(onNew).toHaveBeenCalledOnce();
    });
  });

  it('hides save on a previewable card during session replay', async () => {
    const artifact = sampleArtifact({
      name: 'chart.png',
      filesMetadata: { isDir: false, sizeBytes: 12, entryPoint: 'chart.png' },
    });
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['png'], { type: 'image/png' }),
      }),
      replay: true,
    });

    expect(await screen.findByRole('button', { name: `Enlarge preview of ${artifact.name}` })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Save ${artifact.name}` })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Enlarge ${artifact.name}` })).not.toBeInTheDocument();
  });

  it('hides save when the viewer cannot manage the session', async () => {
    const artifact = sampleArtifact({
      name: 'chart.png',
      filesMetadata: { isDir: false, sizeBytes: 12, entryPoint: 'chart.png' },
    });
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['png'], { type: 'image/png' }),
      }),
      canManage: false,
    });

    expect(await screen.findByRole('button', { name: `Enlarge preview of ${artifact.name}` })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: `Save ${artifact.name}` })).not.toBeInTheDocument();
    });
  });

  it('disables save until the response is complete', async () => {
    const artifact = sampleArtifact({
      name: 'chart.png',
      filesMetadata: { isDir: false, sizeBytes: 12, entryPoint: 'chart.png' },
    });
    const onNew = vi.fn(async () => {});
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['png'], { type: 'image/png' }),
      }),
      onNew,
      isRunning: true,
    });

    const save = await screen.findByRole('button', { name: `Save ${artifact.name}` });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(onNew).not.toHaveBeenCalled();
    fireEvent.mouseEnter(save.parentElement ?? save);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Available after the response is complete');
  });

  it('includes the directory entry point in the save prompt', async () => {
    const artifact = sampleArtifact({
      name: 'site',
      filesMetadata: { isDir: true, sizeBytes: 40, entryPoint: 'index.html' },
    });
    const onNew = vi.fn(async (_message: AppendMessage) => {});
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['<h1>Hi</h1>'], { type: 'text/html' }),
      }),
      onNew,
      path: '/opt/tf/outputs/basic-html',
      entryPoint: 'index.html',
    });

    fireEvent.click(await screen.findByRole('button', { name: `Save ${artifact.name}` }));
    await waitFor(() => {
      expect(onNew).toHaveBeenCalledOnce();
    });
    expect(onNew.mock.calls[0]?.[0].content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: 'Push the sandbox directory /opt/tf/outputs/basic-html to artifacts as a new artifact with entry point index.html',
      }),
    ]);
  });

  it('saves a one-file directory as a directory with its entry point', async () => {
    const artifact = sampleArtifact({
      name: 'site',
      filesMetadata: { isDir: false, sizeBytes: 20, entryPoint: 'index.html' },
    });
    const onNew = vi.fn(async (_message: AppendMessage) => {});
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['<h1>Hi</h1>'], { type: 'text/html' }),
      }),
      onNew,
      path: '/opt/tf/outputs/basic-html',
      entryPoint: 'index.html',
    });

    fireEvent.click(await screen.findByRole('button', { name: `Save ${artifact.name}` }));
    await waitFor(() => {
      expect(onNew).toHaveBeenCalledOnce();
    });
    expect(onNew.mock.calls[0]?.[0].content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: 'Push the sandbox directory /opt/tf/outputs/basic-html to artifacts as a new artifact with entry point index.html',
      }),
    ]);
  });

  it('keeps the original file path when the latest artifact is a folder', async () => {
    const artifact = sampleArtifact({
      name: 'chart.png',
      filesMetadata: { isDir: true, sizeBytes: 40, entryPoint: 'later.html' },
    });
    const onNew = vi.fn(async (_message: AppendMessage) => {});
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['<h1>Hi</h1>'], { type: 'text/html' }),
      }),
      onNew,
      path: '/opt/tf/outputs/basic-html/index.html',
    });

    fireEvent.click(await screen.findByRole('button', { name: `Save ${artifact.name}` }));
    await waitFor(() => {
      expect(onNew).toHaveBeenCalledOnce();
    });
    expect(onNew.mock.calls[0]?.[0].content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: 'Push the sandbox file /opt/tf/outputs/basic-html/index.html to artifacts as a new artifact',
      }),
    ]);
  });

  it('keeps the original directory entry point after a later update', async () => {
    const artifact = sampleArtifact({
      name: 'site',
      filesMetadata: { isDir: true, sizeBytes: 40, entryPoint: 'later.html' },
    });
    const onNew = vi.fn(async (_message: AppendMessage) => {});
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['<h1>Hi</h1>'], { type: 'text/html' }),
      }),
      onNew,
      path: '/opt/tf/outputs/basic-html',
      entryPoint: 'index.html',
    });

    fireEvent.click(await screen.findByRole('button', { name: `Save ${artifact.name}` }));
    await waitFor(() => {
      expect(onNew).toHaveBeenCalledOnce();
    });
    expect(onNew.mock.calls[0]?.[0].content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: 'Push the sandbox directory /opt/tf/outputs/basic-html to artifacts as a new artifact with entry point index.html',
      }),
    ]);
  });

  it('saves an extensionless sandbox file as a file', async () => {
    const artifact = sampleArtifact({
      name: 'page.html',
      filesMetadata: { isDir: false, sizeBytes: 20, entryPoint: 'page.html' },
    });
    const onNew = vi.fn(async (_message: AppendMessage) => {});
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['<h1>Hi</h1>'], { type: 'text/html' }),
      }),
      onNew,
      path: '/opt/tf/outputs/page',
    });

    fireEvent.click(await screen.findByRole('button', { name: `Save ${artifact.name}` }));
    await waitFor(() => {
      expect(onNew).toHaveBeenCalledOnce();
    });
    expect(onNew.mock.calls[0]?.[0].content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: 'Push the sandbox file /opt/tf/outputs/page to artifacts as a new artifact',
      }),
    ]);
  });

  it('saves a single file whose entry point uses a dot segment', async () => {
    const artifact = sampleArtifact({
      name: 'page.html',
      filesMetadata: { isDir: false, sizeBytes: 20, entryPoint: 'index.html' },
    });
    const onNew = vi.fn(async (_message: AppendMessage) => {});
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['<h1>Hi</h1>'], { type: 'text/html' }),
      }),
      onNew,
      path: '/opt/tf/outputs/./index.html',
      entryPoint: './index.html',
    });

    fireEvent.click(await screen.findByRole('button', { name: `Save ${artifact.name}` }));
    await waitFor(() => {
      expect(onNew).toHaveBeenCalledOnce();
    });
    expect(onNew.mock.calls[0]?.[0].content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: 'Push the sandbox file /opt/tf/outputs/./index.html to artifacts as a new artifact',
      }),
    ]);
  });

  it('saves a directory whose name matches its entry file', async () => {
    const artifact = sampleArtifact({
      name: 'site',
      filesMetadata: { isDir: false, sizeBytes: 20, entryPoint: 'index.html' },
    });
    const onNew = vi.fn(async (_message: AppendMessage) => {});
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['<h1>Hi</h1>'], { type: 'text/html' }),
      }),
      onNew,
      path: '/opt/tf/outputs/index.html/',
      entryPoint: 'index.html',
    });

    fireEvent.click(await screen.findByRole('button', { name: `Save ${artifact.name}` }));
    await waitFor(() => {
      expect(onNew).toHaveBeenCalledOnce();
    });
    expect(onNew.mock.calls[0]?.[0].content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: 'Push the sandbox directory /opt/tf/outputs/index.html/ to artifacts as a new artifact with entry point index.html',
      }),
    ]);
  });

  it('falls back to the tool card when push_artifact fails', () => {
    renderPushArtifact({
      result: { error_message: 'Push failed: boom' },
    });

    expect(screen.getByText('push_artifact')).toBeInTheDocument();
    expect(screen.queryByTestId('aui-push-artifact-result')).not.toBeInTheDocument();
  });
});
