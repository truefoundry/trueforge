// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AnalyticsProvider } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import {
  SessionArtifactsDrawerContainer,
  type SessionArtifactsDrawerContainerProps,
} from '@/containers/SessionArtifactsDrawerContainer.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { AgentBuilderCapabilitiesResponse, Artifact, SessionEventItem } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { MAIN_THREAD_ID } from '@/utils/sessionEventTimeline.js';
import {
  createMockAgentUIServer,
  createMockArtifactServer,
  createMockCatalog,
  tenantSessionSharing,
} from '../server/mockServer.js';

function outputEvent(turnId: string, name: string, path: string): SessionEventItem {
  return {
    turnId,
    event: {
      type: 'model.message',
      id: `${turnId}-msg`,
      threadId: MAIN_THREAD_ID,
      createdAt: '2024-01-01T00:00:00.000Z',
      content: ['```sandbox_artifacts', `[${name}](${path})`, '```'].join('\n'),
    },
  };
}

vi.mock('@assistant-ui/react', () => ({
  useAuiState: (selector: (state: unknown) => unknown) =>
    selector({
      thread: { isRunning: false, isLoading: false, messages: [] },
      threads: { isLoading: false },
      threadListItem: { id: 't1', remoteId: 's1' },
    }),
}));

// jsdom does not implement HTMLDialogElement show/showModal/close.
HTMLDialogElement.prototype.showModal = function showModal() {
  this.open = true;
};
HTMLDialogElement.prototype.show = function show() {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close() {
  this.open = false;
};

const artifactsCapabilities = (): AgentBuilderCapabilitiesResponse['data'] => ({
  sandbox: { enabled: true },
  skill: { enabled: true },
  autoModelRouting: { status: 'disabled' },
  sessionSharing: tenantSessionSharing,
  artifacts: { status: 'enabled' },
});

const subject = { subjectId: 'user-1', subjectType: 'user', subjectDisplayName: 'alice' };

function artifact(id: string, name: string): Artifact {
  return {
    id,
    name,
    createdBySubject: subject,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-02T00:00:00.000Z',
    filesMetadata: { isDir: false, sizeBytes: 10, entryPoint: name },
  };
}

const folderMetadata: Artifact['filesMetadata'] = { isDir: true, sizeBytes: 10, entryPoint: 'index.html' };

function siteFolder(): Artifact {
  return { ...artifact('f1', 'Dummy site'), filesMetadata: folderMetadata };
}

async function listSiteFiles({ path = '' }: { id: string; path?: string }) {
  return Promise.resolve(
    path === ''
      ? [
          { path: 'assets/', isDir: true, size: null, lastModified: null },
          { path: 'index.html', isDir: false, size: 10, lastModified: null },
        ]
      : [{ path: 'assets/app.js', isDir: false, size: 5, lastModified: null }],
  );
}

function renderDrawer({
  listSessionArtifacts,
  listArtifactFiles,
  readArtifactFile,
  downloadSandboxFile,
  events,
  eventsReady,
  open = true,
  onOpenChange = () => undefined,
  sessionId = 'sess-1',
  track,
}: {
  listSessionArtifacts: (args: { sessionId: string }) => Promise<Artifact[]>;
  listArtifactFiles?: (args: {
    id: string;
    path?: string;
  }) => Promise<Array<{ path: string; isDir: boolean; size: number | null; lastModified: string | null }>>;
  readArtifactFile?: (args: { id: string; path?: string }) => Promise<Blob>;
  downloadSandboxFile?: (args: { sessionId: string; turnId: string; path: string }) => Promise<Blob>;
  events?: SessionArtifactsDrawerContainerProps['events'];
  eventsReady?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  sessionId?: string;
  track?: (eventName: string, data?: Record<string, string | number | boolean | undefined>) => void;
}) {
  const artifacts = createMockArtifactServer({
    listSessionArtifacts,
    ...(listArtifactFiles === undefined ? {} : { listArtifactFiles }),
    ...(readArtifactFile === undefined ? {} : { readArtifactFile }),
  });
  const server = createMockAgentUIServer({
    catalog: createMockCatalog(),
    artifacts,
    ...(downloadSandboxFile === undefined ? {} : { downloadSandboxFile }),
  });
  return render(
    <SlotsProvider>
      <AnalyticsProvider {...(track === undefined ? {} : { track })}>
        <ServerProvider server={server} capabilities={artifactsCapabilities()}>
          <SessionArtifactsDrawerContainer
            sessionId={sessionId}
            open={open}
            onOpenChange={onOpenChange}
            {...(events === undefined ? {} : { events })}
            {...(eventsReady === undefined ? {} : { eventsReady })}
          />
        </ServerProvider>
      </AnalyticsProvider>
    </SlotsProvider>,
  );
}

describe('SessionArtifactsDrawerContainer', () => {
  it('does not fetch while closed', () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    renderDrawer({ listSessionArtifacts, open: false });
    expect(listSessionArtifacts).not.toHaveBeenCalled();
  });

  it('lists session artifacts when open and auto-previews the first', async () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html'), artifact('a2', 'notes.md')]);
    const track = vi.fn();
    renderDrawer({ listSessionArtifacts, track });

    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalledWith({ sessionId: 'sess-1' }));
    expect(await screen.findByRole('button', { name: 'report.html' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'notes.md' })).toBeInTheDocument();
    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(
        AnalyticsEvents.Artifact.SESSIONS_DRAWER_PREVIEW_OPENED,
        expect.objectContaining({ artifact_id: 'a1' }),
      ),
    );
  });

  it('opens preview when another artifact is selected', async () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html'), artifact('a2', 'notes.md')]);
    const track = vi.fn();
    renderDrawer({ listSessionArtifacts, track });

    await screen.findByRole('button', { name: 'report.html' });
    fireEvent.click(screen.getByRole('button', { name: 'notes.md' }));
    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(
        AnalyticsEvents.Artifact.SESSIONS_DRAWER_PREVIEW_OPENED,
        expect.objectContaining({ artifact_id: 'a2' }),
      ),
    );
  });

  it('shows empty preview hint when the session has no artifacts', async () => {
    const listSessionArtifacts = vi.fn(async () => []);
    renderDrawer({ listSessionArtifacts });
    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalled());
    expect(await screen.findByText('No saved artifacts yet')).toBeInTheDocument();
    expect(screen.getByText('Select an artifact to preview')).toBeInTheDocument();
  });

  it('lists sandbox outputs above saved artifacts and auto-previews the first output', async () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'saved.html')]);
    const downloadSandboxFile = vi.fn(async () => new Blob(['csv'], { type: 'text/csv' }));
    const track = vi.fn();
    renderDrawer({
      listSessionArtifacts,
      downloadSandboxFile,
      track,
      events: [outputEvent('t1', 'report.csv', '/tmp/report.csv')],
    });

    expect(await screen.findByRole('region', { name: 'Outputs' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'report.csv' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'saved.html' })).toBeInTheDocument();
    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(
        AnalyticsEvents.Artifact.SESSIONS_DRAWER_OUTPUT_PREVIEW_OPENED,
        expect.objectContaining({ turn_id: 't1' }),
      ),
    );
    await waitFor(() =>
      expect(downloadSandboxFile).toHaveBeenCalledWith({
        sessionId: 'sess-1',
        turnId: 't1',
        path: '/tmp/report.csv',
      }),
    );
  });

  it('waits for session events before auto-previewing a saved artifact so late Outputs can win', async () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'saved.html')]);
    const downloadSandboxFile = vi.fn(async () => new Blob(['csv'], { type: 'text/csv' }));
    const track = vi.fn();
    const artifacts = createMockArtifactServer({ listSessionArtifacts });
    const server = createMockAgentUIServer({
      catalog: createMockCatalog(),
      artifacts,
      downloadSandboxFile,
    });
    // Retained/stale timeline (no Outputs) while the current `updatedAt` request is still loading.
    const { rerender } = render(
      <SlotsProvider>
        <AnalyticsProvider track={track}>
          <ServerProvider server={server} capabilities={artifactsCapabilities()}>
            <SessionArtifactsDrawerContainer
              sessionId="sess-1"
              open
              onOpenChange={() => undefined}
              events={[]}
              eventsReady={false}
            />
          </ServerProvider>
        </AnalyticsProvider>
      </SlotsProvider>,
    );

    expect(await screen.findByRole('button', { name: 'saved.html' })).toBeInTheDocument();
    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalled());
    expect(track).not.toHaveBeenCalledWith(AnalyticsEvents.Artifact.SESSIONS_DRAWER_PREVIEW_OPENED, expect.anything());
    expect(track).not.toHaveBeenCalledWith(
      AnalyticsEvents.Artifact.SESSIONS_DRAWER_OUTPUT_PREVIEW_OPENED,
      expect.anything(),
    );

    rerender(
      <SlotsProvider>
        <AnalyticsProvider track={track}>
          <ServerProvider server={server} capabilities={artifactsCapabilities()}>
            <SessionArtifactsDrawerContainer
              sessionId="sess-1"
              open
              onOpenChange={() => undefined}
              events={[outputEvent('t1', 'report.csv', '/tmp/report.csv')]}
              eventsReady
            />
          </ServerProvider>
        </AnalyticsProvider>
      </SlotsProvider>,
    );

    expect(await screen.findByRole('region', { name: 'Outputs' })).toBeInTheDocument();
    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(
        AnalyticsEvents.Artifact.SESSIONS_DRAWER_OUTPUT_PREVIEW_OPENED,
        expect.objectContaining({ turn_id: 't1' }),
      ),
    );
    expect(track).not.toHaveBeenCalledWith(
      AnalyticsEvents.Artifact.SESSIONS_DRAWER_PREVIEW_OPENED,
      expect.objectContaining({ artifact_id: 'a1' }),
    );
  });

  it('auto-previews retained Outputs once eventsReady after a failed timeline refresh', async () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'saved.html')]);
    const downloadSandboxFile = vi.fn(async () => new Blob(['csv'], { type: 'text/csv' }));
    const track = vi.fn();
    const artifacts = createMockArtifactServer({ listSessionArtifacts });
    const server = createMockAgentUIServer({
      catalog: createMockCatalog(),
      artifacts,
      downloadSandboxFile,
    });
    const retainedOutputs = [outputEvent('t1', 'report.csv', '/tmp/report.csv')];
    const { rerender } = render(
      <SlotsProvider>
        <AnalyticsProvider track={track}>
          <ServerProvider server={server} capabilities={artifactsCapabilities()}>
            <SessionArtifactsDrawerContainer
              sessionId="sess-1"
              open
              onOpenChange={() => undefined}
              events={retainedOutputs}
              eventsReady={false}
            />
          </ServerProvider>
        </AnalyticsProvider>
      </SlotsProvider>,
    );

    expect(await screen.findByRole('region', { name: 'Outputs' })).toBeInTheDocument();
    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalled());
    expect(track).not.toHaveBeenCalledWith(
      AnalyticsEvents.Artifact.SESSIONS_DRAWER_OUTPUT_PREVIEW_OPENED,
      expect.anything(),
    );

    // Refresh failed; caller keeps retained events and marks the timeline settled.
    rerender(
      <SlotsProvider>
        <AnalyticsProvider track={track}>
          <ServerProvider server={server} capabilities={artifactsCapabilities()}>
            <SessionArtifactsDrawerContainer
              sessionId="sess-1"
              open
              onOpenChange={() => undefined}
              events={retainedOutputs}
              eventsReady
            />
          </ServerProvider>
        </AnalyticsProvider>
      </SlotsProvider>,
    );

    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(
        AnalyticsEvents.Artifact.SESSIONS_DRAWER_OUTPUT_PREVIEW_OPENED,
        expect.objectContaining({ turn_id: 't1' }),
      ),
    );
  });

  it('auto-previews a folder entry file and expands the folder so the file is selected', async () => {
    const listSessionArtifacts = vi.fn(async () => [siteFolder()]);
    renderDrawer({
      listSessionArtifacts,
      listArtifactFiles: listSiteFiles,
      readArtifactFile: async () => new Blob(['<p>hi</p>'], { type: 'text/html' }),
    });

    const folderRow = await screen.findByRole('button', { name: 'Dummy site' });
    await waitFor(() => expect(folderRow).toHaveAttribute('aria-expanded', 'true'));
    expect(folderRow.parentElement).not.toHaveClass('bg-secondary-button-hover');
    // Avoid the preview chrome "Download index.html" control; the tree row's name starts with the path.
    const entry = await screen.findByRole('button', { name: /^index\.html/ });
    expect(entry).toHaveAttribute('aria-current', 'true');
  });

  it('fills the drawer preview pane by default and portals full-page expand into aui_main-pane', async () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    const onOpenChange = vi.fn();
    const artifacts = createMockArtifactServer({ listSessionArtifacts });
    const server = createMockAgentUIServer({
      catalog: createMockCatalog(),
      artifacts,
    });
    const { container } = render(
      <SlotsProvider>
        <ServerProvider server={server} capabilities={artifactsCapabilities()}>
          <div data-slot="aui_main-pane" className="relative">
            <SessionArtifactsDrawerContainer sessionId="sess-1" open onOpenChange={onOpenChange} />
          </div>
        </ServerProvider>
      </SlotsProvider>,
    );

    const preview = await waitFor(() => {
      const el = container.querySelector('[data-slot="aui_file-preview"]');
      expect(el).not.toBeNull();
      return el;
    });
    expect(preview).toHaveAttribute('data-placement', 'fill');

    const drawerDialog = container.querySelector('dialog.aui-side-drawer');
    expect(drawerDialog).not.toBeNull();
    expect(drawerDialog).toHaveAttribute('open');

    fireEvent.click(screen.getByRole('button', { name: 'Full page' }));
    const mainPane = container.querySelector('[data-slot="aui_main-pane"]');
    await waitFor(() => {
      const expanded = mainPane?.querySelector(':scope > dialog > [data-slot="aui_file-preview"]');
      expect(expanded).not.toBeNull();
      expect(expanded).toHaveAttribute('data-placement', 'full');
    });
    // Expanding must not close the underlying drawer.
    expect(drawerDialog).toHaveAttribute('open');
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByRole('button', { name: 'Exit full page' }));
    await waitFor(() => {
      const restored = drawerDialog?.querySelector('[data-slot="aui_file-preview"]');
      expect(restored).not.toBeNull();
      expect(restored).toHaveAttribute('data-placement', 'fill');
    });
  });

  it('remounts the list when the session changes while open', async () => {
    const many = Array.from({ length: 8 }, (_, index) => artifact(`a${String(index)}`, `file-${String(index)}.txt`));
    const listSessionArtifacts = vi.fn(async ({ sessionId }: { sessionId: string }) =>
      sessionId === 'sess-1' ? many : [artifact('b1', 'other.txt'), ...many.slice(1)],
    );
    const artifacts = createMockArtifactServer({ listSessionArtifacts });
    const server = createMockAgentUIServer({
      catalog: createMockCatalog(),
      artifacts,
    });
    const { rerender } = render(
      <SlotsProvider>
        <ServerProvider server={server} capabilities={artifactsCapabilities()}>
          <SessionArtifactsDrawerContainer sessionId="sess-1" open onOpenChange={() => undefined} />
        </ServerProvider>
      </SlotsProvider>,
    );

    await screen.findByRole('button', { name: 'file-0.txt' });
    expect(screen.getByRole('button', { name: 'file-7.txt' })).toBeInTheDocument();

    rerender(
      <SlotsProvider>
        <ServerProvider server={server} capabilities={artifactsCapabilities()}>
          <SessionArtifactsDrawerContainer sessionId="sess-2" open onOpenChange={() => undefined} />
        </ServerProvider>
      </SlotsProvider>,
    );

    await screen.findByRole('button', { name: 'other.txt' });
    expect(screen.queryByRole('button', { name: 'file-0.txt' })).not.toBeInTheDocument();
  });

  it('Escape on the preview closes only the preview, not the drawer', async () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    const onOpenChange = vi.fn();
    renderDrawer({ listSessionArtifacts, onOpenChange });

    const preview = await screen.findByRole('complementary', { name: 'Preview of report.html' });
    expect(screen.getByRole('dialog', { name: 'Artifacts' })).toHaveAttribute('open');

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    preview.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);

    await waitFor(() => {
      expect(screen.getByText('Select an artifact to preview')).toBeInTheDocument();
    });
    expect(screen.getByRole('dialog', { name: 'Artifacts' })).toHaveAttribute('open');
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});
