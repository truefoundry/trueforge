// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AnalyticsProvider } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { SessionArtifactsToggleButton } from '@/atoms/artifacts/SessionArtifactsToggleButton.js';
import { CompactLayoutProvider } from '@/atoms/lib/CompactLayoutContext.js';
import { SESSION_ARTIFACTS_RUN_POLL_MS, SessionArtifactsContainer } from '@/containers/SessionArtifactsContainer.js';
import { SessionArtifactsPanelProvider } from '@/containers/SessionArtifactsPanelContext.js';
import { FilePreviewProvider, useFilePreview } from '@/filePreview/FilePreviewContext.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { AgentBuilderCapabilitiesResponse, Artifact } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import {
  createMockAgentUIServer,
  createMockArtifactServer,
  createMockCatalog,
  tenantSessionSharing,
} from '../server/mockServer.js';

const runtimeState = vi.hoisted(() => ({ remoteId: 's1' as string | null, isRunning: false }));

vi.mock('@assistant-ui/react', () => ({
  useAui: () => ({}),
  useAuiState: (selector: (state: unknown) => unknown) =>
    selector({
      thread: { isRunning: runtimeState.isRunning, isLoading: false, messages: [] },
      threads: { isLoading: false },
      threadListItem: { id: 't1', remoteId: runtimeState.remoteId },
    }),
}));

const artifactsCapabilities = (status: 'enabled' | 'not_supported'): AgentBuilderCapabilitiesResponse['data'] => ({
  sandbox: { enabled: true },
  skill: { enabled: true },
  autoModelRouting: { status: 'disabled' },
  sessionSharing: tenantSessionSharing,
  artifacts: { status },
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

function siteFolder(updatedAt = '2024-01-02T00:00:00.000Z'): Artifact {
  return { ...artifact('f1', 'Dummy site'), updatedAt, filesMetadata: folderMetadata };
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

function PreviewProbe() {
  const { target } = useFilePreview();
  return (
    <>
      <output aria-label="Preview target">{target?.name ?? 'none'}</output>
      {/* FilePreviewHost is not mounted here, so reading the file is triggered by hand. */}
      <button type="button" onClick={() => void target?.load()}>
        load preview
      </button>
    </>
  );
}

function renderContainer({
  artifacts,
  track,
  withToggle = false,
  defaultOpen = true,
  compact = false,
  status = 'enabled',
}: {
  artifacts: ReturnType<typeof createMockArtifactServer> | undefined;
  track?: (eventName: string, data?: Record<string, string | number | boolean | undefined>) => void;
  withToggle?: boolean;
  defaultOpen?: boolean;
  compact?: boolean;
  status?: 'enabled' | 'not_supported';
}) {
  const server = createMockAgentUIServer({
    catalog: createMockCatalog(),
    ...(artifacts === undefined ? {} : { artifacts }),
  });
  const tree = (
    <SlotsProvider>
      <AnalyticsProvider {...(track === undefined ? {} : { track })}>
        <ServerProvider server={server} capabilities={artifactsCapabilities(status)}>
          <FilePreviewProvider>
            <SessionArtifactsPanelProvider defaultOpen={defaultOpen}>
              {withToggle ? <SessionArtifactsToggleButton /> : null}
              <SessionArtifactsContainer />
              <PreviewProbe />
            </SessionArtifactsPanelProvider>
          </FilePreviewProvider>
        </ServerProvider>
      </AnalyticsProvider>
    </SlotsProvider>
  );
  return render(compact ? <CompactLayoutProvider>{tree}</CompactLayoutProvider> : tree);
}

describe('SessionArtifactsContainer', () => {
  beforeEach(() => {
    runtimeState.remoteId = 's1';
    runtimeState.isRunning = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls the session list while a run is active', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    runtimeState.isRunning = true;
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    renderContainer({ artifacts: createMockArtifactServer({ listSessionArtifacts }) });

    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalledTimes(1));
    await act(() => vi.advanceTimersByTimeAsync(SESSION_ARTIFACTS_RUN_POLL_MS));
    expect(listSessionArtifacts.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('does not poll once the run is idle', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    renderContainer({ artifacts: createMockArtifactServer({ listSessionArtifacts }) });

    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalledTimes(1));
    await act(() => vi.advanceTimersByTimeAsync(SESSION_ARTIFACTS_RUN_POLL_MS * 2));
    expect(listSessionArtifacts).toHaveBeenCalledTimes(1);
  });

  it('shows skeleton rows until the first list arrives', async () => {
    let resolveList: (artifacts: Artifact[]) => void = () => undefined;
    const listSessionArtifacts = vi.fn(
      () =>
        new Promise<Artifact[]>(resolve => {
          resolveList = resolve;
        }),
    );
    renderContainer({ artifacts: createMockArtifactServer({ listSessionArtifacts }) });

    expect(await screen.findByRole('status', { name: 'Loading artifacts' })).toBeInTheDocument();
    expect(screen.queryByText('No saved artifacts yet')).not.toBeInTheDocument();

    resolveList([artifact('a1', 'report.html')]);
    expect(await screen.findByText('report.html')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading artifacts' })).not.toBeInTheDocument();
  });

  it('lists a folder artifact as a tree, previews its entry file and opens a picked file on its own', async () => {
    const listSessionArtifacts = vi.fn(async () => [siteFolder()]);
    const listArtifactFiles = vi.fn(listSiteFiles);
    const track = vi.fn();
    renderContainer({
      artifacts: createMockArtifactServer({ listSessionArtifacts, listArtifactFiles }),
      track,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Dummy site' }));
    expect(screen.getByLabelText('Preview target')).toHaveTextContent('index.html');
    expect(await screen.findByRole('button', { name: /index\.html/ })).toBeInTheDocument();
    expect(listArtifactFiles).toHaveBeenCalledWith({ id: 'f1', path: '' });
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Artifact.SESSION_CARD_FOLDER_TOGGLED, { artifact_id: 'f1' });

    fireEvent.click(screen.getByRole('button', { name: /^assets$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /app\.js/ }));
    expect(listArtifactFiles).toHaveBeenCalledWith({ id: 'f1', path: 'assets/' });
    // The card already is the tree, so the preview opens on the picked file alone.
    expect(screen.getByLabelText('Preview target')).toHaveTextContent('app.js');
    expect(screen.getByLabelText('Preview target')).not.toHaveTextContent('Dummy site');
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Artifact.SESSION_CARD_PREVIEW_OPENED, { artifact_id: 'f1' });
  });

  it('marks the previewed file as selected and leaves the folder row plain, starting with the entry file', async () => {
    const listSessionArtifacts = vi.fn(async () => [siteFolder()]);
    renderContainer({
      artifacts: createMockArtifactServer({ listSessionArtifacts, listArtifactFiles: listSiteFiles }),
    });

    const folderRow = await screen.findByRole('button', { name: 'Dummy site' });
    fireEvent.click(folderRow);
    const file = await screen.findByRole('button', { name: /index\.html/ });
    expect(file).toHaveAttribute('aria-current', 'true');
    expect(folderRow.parentElement).not.toHaveClass('bg-secondary-button-hover');

    fireEvent.click(screen.getByRole('button', { name: /^assets$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /app\.js/ }));
    expect(screen.getByLabelText('Preview target')).toHaveTextContent('app.js');
    expect(screen.getByRole('button', { name: /app\.js/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: /index\.html/ })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('button', { name: 'Dummy site' }).parentElement).not.toHaveClass(
      'bg-secondary-button-hover',
    );
  });

  it('drops expanded subfolders when a new version of the folder arrives while a run polls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    runtimeState.isRunning = true;
    let updatedAt = '2024-01-02T00:00:00.000Z';
    const listSessionArtifacts = vi.fn(async () => [siteFolder(updatedAt)]);
    renderContainer({
      artifacts: createMockArtifactServer({ listSessionArtifacts, listArtifactFiles: listSiteFiles }),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Dummy site' }));
    fireEvent.click(await screen.findByRole('button', { name: /^assets$/ }));
    expect(await screen.findByText('app.js')).toBeInTheDocument();

    // The old version's subfolder listing must not outlive the version it was read from.
    updatedAt = '2024-01-03T00:00:00.000Z';
    await act(() => vi.advanceTimersByTimeAsync(SESSION_ARTIFACTS_RUN_POLL_MS));
    expect(await screen.findByRole('button', { name: /index\.html/ })).toBeInTheDocument();
    expect(screen.queryByText('app.js')).not.toBeInTheDocument();
  });

  it('lists the session artifacts and opens a preview from a row', async () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    const readArtifactFile = vi.fn(async () => new Blob(['<p>hi</p>'], { type: 'text/html' }));
    const track = vi.fn();
    renderContainer({ artifacts: createMockArtifactServer({ listSessionArtifacts, readArtifactFile }), track });

    fireEvent.click(await screen.findByText('report.html'));

    expect(listSessionArtifacts).toHaveBeenCalledWith({ sessionId: 's1' });
    expect(screen.getByLabelText('Preview target')).toHaveTextContent('report.html');
    fireEvent.click(screen.getByRole('button', { name: 'load preview' }));
    expect(readArtifactFile).toHaveBeenCalledWith({ id: 'a1' });
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Artifact.SESSION_CARD_PREVIEW_OPENED, { artifact_id: 'a1' });
  });

  it('hides the card when the header toggle turns it off and shows it again', async () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    const track = vi.fn();
    renderContainer({
      artifacts: createMockArtifactServer({ listSessionArtifacts }),
      track,
      withToggle: true,
    });

    expect(await screen.findByText('report.html')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Outputs' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    const column = () => screen.getByLabelText('Session artifacts').closest('[data-state]');
    expect(column()).toHaveAttribute('data-state', 'open');

    fireEvent.click(toggle);
    // The column collapses in place rather than unmounting, so it can animate.
    expect(column()).toHaveAttribute('data-state', 'closed');
    expect(column()).toHaveClass('invisible');
    // Collapsed height keeps the column from holding vertical space while closed.
    expect(column()).toHaveClass('h-0');
    expect(screen.getByRole('button', { name: 'Outputs' })).toHaveAttribute('aria-pressed', 'false');
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Artifact.SESSION_CARD_TOGGLED, { open: false });

    fireEvent.click(screen.getByRole('button', { name: 'Outputs' }));
    expect(column()).toHaveAttribute('data-state', 'open');
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Artifact.SESSION_CARD_TOGGLED, { open: true });
  });

  it('keeps the toggle available and shows an empty state when the session has no artifacts', async () => {
    const listSessionArtifacts = vi.fn(async () => []);
    renderContainer({ artifacts: createMockArtifactServer({ listSessionArtifacts }), withToggle: true });

    expect(screen.getByRole('button', { name: 'Outputs' })).toBeInTheDocument();
    expect(await screen.findByText('No saved artifacts yet')).toBeInTheDocument();
  });

  it('does not list or poll while closed, and refetches each time it is opened', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    runtimeState.isRunning = true;
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    renderContainer({
      artifacts: createMockArtifactServer({ listSessionArtifacts }),
      withToggle: true,
      defaultOpen: false,
    });

    await act(() => vi.advanceTimersByTimeAsync(SESSION_ARTIFACTS_RUN_POLL_MS * 2));
    expect(listSessionArtifacts).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Outputs' }));
    expect(await screen.findByText('report.html')).toBeInTheDocument();
    expect(listSessionArtifacts).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Outputs' }));
    const callsWhileClosed = listSessionArtifacts.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(SESSION_ARTIFACTS_RUN_POLL_MS * 2));
    expect(listSessionArtifacts).toHaveBeenCalledTimes(callsWhileClosed);

    fireEvent.click(screen.getByRole('button', { name: 'Outputs' }));
    await waitFor(() => expect(listSessionArtifacts.mock.calls.length).toBeGreaterThan(callsWhileClosed));
  });

  it('hides the card and toggle in compact layouts, where there is no room beside the chat', () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    renderContainer({
      artifacts: createMockArtifactServer({ listSessionArtifacts }),
      withToggle: true,
      compact: true,
    });

    expect(screen.queryByRole('button', { name: 'Outputs' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Session artifacts')).not.toBeInTheDocument();
    expect(listSessionArtifacts).not.toHaveBeenCalled();
  });

  it('hides the card and toggle when capabilities do not enable artifacts', () => {
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    renderContainer({
      artifacts: createMockArtifactServer({ listSessionArtifacts }),
      withToggle: true,
      status: 'not_supported',
    });

    expect(screen.queryByRole('button', { name: 'Outputs' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Session artifacts')).not.toBeInTheDocument();
    expect(listSessionArtifacts).not.toHaveBeenCalled();
  });

  it('hides the toggle until the thread has a stored session', () => {
    runtimeState.remoteId = null;
    renderContainer({ artifacts: createMockArtifactServer(), withToggle: true });

    expect(screen.queryByRole('button', { name: 'Outputs' })).not.toBeInTheDocument();
  });

  it('renders nothing without an artifact server or a stored session', async () => {
    const { unmount } = renderContainer({ artifacts: undefined });
    expect(screen.queryByLabelText('Session artifacts')).not.toBeInTheDocument();
    unmount();

    runtimeState.remoteId = null;
    const listSessionArtifacts = vi.fn(async () => [artifact('a1', 'report.html')]);
    renderContainer({ artifacts: createMockArtifactServer({ listSessionArtifacts }) });
    expect(screen.queryByLabelText('Session artifacts')).not.toBeInTheDocument();
    expect(listSessionArtifacts).not.toHaveBeenCalled();
  });
});
