// @vitest-environment jsdom
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type AttachmentAdapter,
  type PendingAttachment,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ComposerArtifactsPanel } from '@/atoms/artifacts/ComposerArtifactsPanel.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { AgentBuilderCapabilitiesResponse, Artifact } from '@/server/types.js';
import { createMockAgentUIServer, createMockArtifactServer, tenantSessionSharing } from '../../server/mockServer.js';

const enabledCapabilities: AgentBuilderCapabilitiesResponse['data'] = {
  sandbox: { enabled: true },
  skill: { enabled: true },
  autoModelRouting: { status: 'disabled' },
  sessionSharing: tenantSessionSharing,
  artifacts: { status: 'enabled' },
};

const subject = { subjectId: 'user-1', subjectType: 'user' as const, subjectDisplayName: 'alice' };

function artifact(overrides: Partial<Artifact> & Pick<Artifact, 'id' | 'name'>): Artifact {
  return {
    createdBySubject: subject,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-02T00:00:00.000Z',
    filesMetadata: { isDir: false, sizeBytes: 10, entryPoint: 'index.md' },
    ...overrides,
  };
}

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

describe('ComposerArtifactsPanel', () => {
  it('lists artifacts, attaches one, and searches by name', async () => {
    const listArtifacts = vi
      .fn()
      .mockResolvedValueOnce({
        data: [artifact({ id: 'a1', name: 'Q4 brief' }), artifact({ id: 'a2', name: 'Eval results' })],
      })
      .mockResolvedValue({
        data: [artifact({ id: 'a1', name: 'Q4 brief' })],
      });

    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer({ listArtifacts }),
    });

    render(
      <AttachmentRuntimeHarness>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ComposerArtifactsPanel />
        </ServerProvider>
      </AttachmentRuntimeHarness>,
    );

    const option = await screen.findByRole('option', { name: /Q4 brief/ });
    expect(option).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('option', { name: /Eval results/ })).toBeInTheDocument();

    fireEvent.click(option);
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Q4 brief/ })).toHaveAttribute('aria-selected', 'true');
    });

    fireEvent.change(screen.getByPlaceholderText('Search artifacts...'), { target: { value: 'Q4' } });
    await waitFor(() => {
      expect(listArtifacts).toHaveBeenCalledWith(expect.objectContaining({ name: 'Q4' }));
    });
  });

  it('loads the next page when the list sentinel intersects', async () => {
    const listArtifacts = vi
      .fn()
      .mockResolvedValueOnce({
        data: [artifact({ id: 'a1', name: 'Q4 brief' })],
        nextPageToken: 'page-2',
      })
      .mockResolvedValueOnce({
        data: [artifact({ id: 'a2', name: 'Eval results' })],
      });

    const server = createMockAgentUIServer({
      artifacts: createMockArtifactServer({ listArtifacts }),
    });

    const observe = vi.fn();
    const disconnect = vi.fn();
    let intersectionCallback: IntersectionObserverCallback | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          intersectionCallback = callback;
        }
        observe = observe;
        disconnect = disconnect;
        unobserve = vi.fn();
        takeRecords = () => [];
        root = null;
        rootMargin = '';
        thresholds = [];
      },
    );

    render(
      <AttachmentRuntimeHarness>
        <ServerProvider server={server} capabilities={enabledCapabilities}>
          <ComposerArtifactsPanel />
        </ServerProvider>
      </AttachmentRuntimeHarness>,
    );

    expect(await screen.findByRole('option', { name: /Q4 brief/ })).toBeInTheDocument();
    await waitFor(() => expect(observe).toHaveBeenCalled());
    intersectionCallback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);

    expect(await screen.findByRole('option', { name: /Eval results/ })).toBeInTheDocument();
    expect(listArtifacts).toHaveBeenCalledTimes(2);
    expect(listArtifacts).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: 'page-2' }));
  });
});
