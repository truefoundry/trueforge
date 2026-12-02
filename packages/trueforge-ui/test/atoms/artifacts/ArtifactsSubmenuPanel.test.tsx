// @vitest-environment jsdom
import {
  AssistantRuntimeProvider,
  useAuiState,
  useExternalStoreRuntime,
  type AttachmentAdapter,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ArtifactsSubmenuPanel } from '@/atoms/artifacts/ArtifactsSubmenuPanel.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { Artifact, ArtifactServer } from '@/server/types.js';
import { createMockAgentUIServer, createMockArtifactServer } from '../../server/mockServer.js';

const subject = { subjectId: 'user-1', subjectType: 'user', subjectDisplayName: 'alice' };

function artifact(id: string, name: string): Artifact {
  return {
    id,
    name,
    createdBySubject: subject,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-02T00:00:00.000Z',
  };
}

// jsdom's Blob has no arrayBuffer, which the production adapter uses to reject folders.
const stagingAdapter: AttachmentAdapter = {
  accept: '*',
  add: async ({ file }) => ({
    id: `pending-${file.name}`,
    type: 'file',
    name: file.name,
    contentType: file.type,
    file,
    status: { type: 'requires-action', reason: 'composer-send' },
  }),
  remove: async () => {},
  send: async attachment => ({ ...attachment, status: { type: 'complete' }, content: [] }),
};

const intersectionCallbacks: IntersectionObserverCallback[] = [];

class IntersectionObserverStub {
  constructor(callback: IntersectionObserverCallback) {
    intersectionCallbacks.push(callback);
  }
  observe() {}
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return [];
  }
}

afterEach(() => {
  intersectionCallbacks.length = 0;
  vi.unstubAllGlobals();
});

function AttachmentNames() {
  const names = useAuiState(state => state.composer.attachments.map(item => item.name).join(','));
  return <span data-testid="staged">{names}</span>;
}

function renderPanel({ artifacts, onClose = vi.fn() }: { artifacts: ArtifactServer; onClose?: () => void }) {
  function Harness({ children }: { children: ReactNode }) {
    const runtime = useExternalStoreRuntime({
      messages: [] as ThreadMessageLike[],
      convertMessage: (message: ThreadMessageLike) => message,
      onNew: async () => {},
      adapters: { attachments: stagingAdapter },
    });
    return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
  }

  render(
    <Harness>
      <ServerProvider server={createMockAgentUIServer({ artifacts })}>
        <ArtifactsSubmenuPanel onClose={onClose} />
        <AttachmentNames />
      </ServerProvider>
    </Harness>,
  );
  return { onClose };
}

describe('ArtifactsSubmenuPanel', () => {
  it('lists artifacts with no search field or grouping', async () => {
    const listArtifacts = vi.fn(async () => ({ data: [artifact('a1', 'Q4 brief'), artifact('a2', 'Eval results')] }));
    renderPanel({ artifacts: createMockArtifactServer({ listArtifacts }) });

    expect(await screen.findByRole('button', { name: /Q4 brief/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Eval results/ })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(listArtifacts).toHaveBeenCalledWith({ limit: 25 });
  });

  it('shows an empty note when there are no artifacts', async () => {
    renderPanel({ artifacts: createMockArtifactServer() });
    expect(await screen.findByText(/No artifacts available to attach/)).toBeInTheDocument();
  });

  it('stages the picked artifact as a file and closes the menu', async () => {
    const readArtifactFile = vi.fn(async () => new Blob(['# Hello'], { type: 'text/markdown' }));
    const { onClose } = renderPanel({
      artifacts: createMockArtifactServer({
        listArtifacts: async () => ({ data: [artifact('a1', 'brief.md')] }),
        readArtifactFile,
      }),
    });

    fireEvent.click(await screen.findByRole('button', { name: /brief\.md/ }));

    await waitFor(() => expect(screen.getByTestId('staged')).toHaveTextContent('brief.md'));
    expect(readArtifactFile).toHaveBeenCalledWith({ id: 'a1' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps the menu open and stages nothing when the file cannot be read', async () => {
    const { onClose } = renderPanel({
      artifacts: createMockArtifactServer({
        listArtifacts: async () => ({ data: [artifact('a1', 'brief.md')] }),
        readArtifactFile: async () => {
          throw new Error('boom');
        },
      }),
    });

    fireEvent.click(await screen.findByRole('button', { name: /brief\.md/ }));

    await waitFor(() => expect(screen.getByRole('button', { name: /brief\.md/ })).toBeEnabled());
    expect(screen.getByTestId('staged')).toBeEmptyDOMElement();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('loads the next page when the end of the list scrolls into view', async () => {
    vi.stubGlobal('IntersectionObserver', IntersectionObserverStub);
    const listArtifacts = vi.fn(async ({ pageToken }: { pageToken?: string } = {}) =>
      pageToken === undefined
        ? { data: [artifact('a1', 'First page')], nextPageToken: 'tok_2' }
        : { data: [artifact('a2', 'Second page')] },
    );
    renderPanel({ artifacts: createMockArtifactServer({ listArtifacts }) });

    await screen.findByRole('button', { name: /First page/ });
    await waitFor(() => expect(intersectionCallbacks.length).toBeGreaterThan(0));

    act(() => {
      intersectionCallbacks.at(-1)?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });

    expect(await screen.findByRole('button', { name: /Second page/ })).toBeInTheDocument();
    expect(listArtifacts).toHaveBeenLastCalledWith({ limit: 25, pageToken: 'tok_2' });
  });
});
