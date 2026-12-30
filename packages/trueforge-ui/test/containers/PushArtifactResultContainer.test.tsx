// @vitest-environment jsdom
import { ThreadPrimitive } from '@assistant-ui/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AnalyticsProvider } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { AssistantMessageContainer } from '@/containers/AssistantMessageContainer.js';
import { FilePreviewProvider, useFilePreview } from '@/filePreview/FilePreviewContext.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { Artifact, ListPermissionsResponse, PermissionsServer } from '@/server/types.js';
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
  path = '/opt/tf/outputs/basic-html/index.html',
  permissions,
}: {
  result: unknown;
  artifacts?: ReturnType<typeof createMockArtifactServer>;
  track?: (eventName: string, data?: Record<string, string | number | boolean | undefined>) => void;
  path?: string;
  permissions?: PermissionsServer;
}) {
  const server = createMockAgentUIServer({
    ...(artifacts === undefined ? {} : { artifacts }),
    ...(permissions === undefined ? {} : { permissions }),
  });
  return render(
    <SlotsProvider>
      <AnalyticsProvider {...(track === undefined ? {} : { track })}>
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
                    args: { path },
                    result,
                  },
                ],
              },
            ]}
          >
            <FilePreviewProvider>
              <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
              <PreviewProbe />
            </FilePreviewProvider>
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
    // The tool call itself still renders as a normal step alongside the preview card.
    expect(screen.getByText(`Save artifact · ${artifact.name}`)).toBeInTheDocument();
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

  it('opens FilePreview through artifactPreviewTarget from the preview card', async () => {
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
      expect(screen.getByRole('button', { name: `Enlarge preview of ${artifact.name}` })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: `Enlarge preview of ${artifact.name}` }));

    await waitFor(() => {
      expect(screen.getByLabelText('Preview target')).toHaveTextContent(artifact.name);
    });
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Artifact.CHAT_PREVIEW_OPENED, {
      artifact_id: artifact.id,
    });
  });

  it('shows a static file card with type and download for a binary artifact', async () => {
    const artifact = sampleArtifact({
      name: 'Trueforge landing',
      filesMetadata: { isDir: false, sizeBytes: 4, entryPoint: 'landing.zip' },
    });
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['PK\0\0']),
      }),
    });

    expect(await screen.findByText('ZIP')).toBeInTheDocument();
    expect(screen.queryByText('Artifact saved')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /preview/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Download ${artifact.name}` })).toBeInTheDocument();
  });

  it('keeps a folder artifact openable when its entry file has no preview', async () => {
    const artifact = sampleArtifact({
      name: 'site',
      filesMetadata: { isDir: true, sizeBytes: 4, entryPoint: 'bundle.zip' },
    });
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['PK\0\0']),
      }),
    });

    expect(await screen.findByText('ZIP')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Download ${artifact.name}` })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `Enlarge preview of ${artifact.name}` }));
    await waitFor(() => {
      expect(screen.getByLabelText('Preview target')).toHaveTextContent(artifact.name);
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

  it('hides download when the permissions server grants no read on the artifact', async () => {
    const artifact = sampleArtifact();

    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => new Blob(['hello']),
      }),
      permissions: {
        listPermissions: vi.fn(
          async ({ resourceIds }: { resourceIds: string[] }): Promise<ListPermissionsResponse> => ({
            data: {
              type: 'artifact',
              permissions: Object.fromEntries(resourceIds.map(id => [id, []])),
            },
          }),
        ),
      },
    });

    expect(await screen.findByRole('button', { name: `Enlarge preview of ${artifact.name}` })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Download ${artifact.name}` })).not.toBeInTheDocument();
  });

  it('thumbnails a folder artifact from its entry file and hides download', async () => {
    const artifact = sampleArtifact({
      name: 'site',
      filesMetadata: { isDir: true, sizeBytes: 10, entryPoint: 'index.html' },
    });
    const readArtifactFile = vi.fn(async () => new Blob(['<!doctype html><p>hi</p>'], { type: 'text/html' }));

    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile,
      }),
    });

    expect(await screen.findByRole('button', { name: `Enlarge preview of ${artifact.name}` })).toBeInTheDocument();
    expect(readArtifactFile).toHaveBeenCalledWith({ id: artifact.id, path: 'index.html' });
    expect(screen.queryByRole('button', { name: `Download ${artifact.name}` })).not.toBeInTheDocument();
  });

  it('shows an Artifact badge on saved preview cards and no save button', async () => {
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
    });

    expect(await screen.findByRole('button', { name: `Enlarge preview of ${artifact.name}` })).toBeInTheDocument();
    expect(screen.getByText('Artifact')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Save ${artifact.name}` })).not.toBeInTheDocument();
  });

  it('shows a static file card when the artifact entry file fails to load', async () => {
    const artifact = sampleArtifact({
      name: 'notes.txt',
      filesMetadata: { isDir: false, sizeBytes: 12, entryPoint: 'notes.txt' },
    });
    renderPushArtifact({
      result: { artifact_id: artifact.id, name: artifact.name },
      artifacts: createMockArtifactServer({
        getArtifact: async () => artifact,
        readArtifactFile: async () => {
          throw new Error('Forbidden');
        },
      }),
    });

    expect(await screen.findByText('TXT')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Enlarge preview of ${artifact.name}` })).not.toBeInTheDocument();
    expect(screen.queryByText('Artifact saved')).not.toBeInTheDocument();
  });

  it('falls back to the tool card when push_artifact fails', () => {
    renderPushArtifact({
      result: { error_message: 'Push failed: boom' },
    });

    expect(screen.getByText('Save artifact · index.html')).toBeInTheDocument();
    expect(screen.queryByTestId('aui-push-artifact-result')).not.toBeInTheDocument();
  });
});
