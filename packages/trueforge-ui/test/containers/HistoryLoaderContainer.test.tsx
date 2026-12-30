// @vitest-environment jsdom
import { AssistantRuntimeProvider, useExternalStoreRuntime, type ThreadMessageLike } from '@assistant-ui/react';
import { render, screen, waitFor } from '@testing-library/react';
import { trueForgeExtras } from '@truefoundry/trueforge-assistant-ui-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HistoryLoaderContainer } from '@/containers/HistoryLoaderContainer.js';

type ObserverCallback = (entries: Array<{ isIntersecting: boolean }>) => void;

let observerCallbacks: ObserverCallback[] = [];

class IntersectionObserverStub {
  constructor(callback: ObserverCallback) {
    observerCallbacks.push(callback);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  observerCallbacks = [];
  vi.stubGlobal('IntersectionObserver', IntersectionObserverStub);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function Harness({
  hasOlderHistory,
  isLoadingOlderHistory = false,
  loadOlderHistory = async () => {},
}: {
  hasOlderHistory: boolean;
  isLoadingOlderHistory?: boolean;
  loadOlderHistory?: () => Promise<void>;
}) {
  const messages: ThreadMessageLike[] = [];
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    convertMessage: (m: ThreadMessageLike) => m,
    onNew: async () => {},
    extras: trueForgeExtras.provide({
      pendingApprovals: [],
      pendingToolResponses: [],
      pendingMcpAuth: null,
      resumeUnavailable: false,
      sandboxId: undefined,
      respondToToolApproval: async () => {},
      respondToToolResponse: async () => {},
      continueMcpAuth: async () => {},
      downloadSandboxFile: async () => new Blob(),
      cancel: async () => {},
      resetFromTurn: async () => {},
      reload: () => {},
      hasOlderHistory,
      isLoadingOlderHistory,
      loadOlderHistory,
      draft: null,
      lastUsedModel: undefined,
    }),
  });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <HistoryLoaderContainer />
    </AssistantRuntimeProvider>
  );
}

describe('HistoryLoaderContainer', () => {
  it('renders nothing when there is no older history', () => {
    render(<Harness hasOlderHistory={false} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('renders the sentinel when older history is available', () => {
    render(<Harness hasOlderHistory={true} />);
    expect(screen.getByRole('status', { name: 'Scroll up to load older messages' })).toBeInTheDocument();
  });

  it('shows the spinner while a page is being fetched', () => {
    render(<Harness hasOlderHistory={true} isLoadingOlderHistory={true} />);
    expect(screen.getByRole('status', { name: 'Loading older messages' })).toBeInTheDocument();
  });

  it('loads older history when the sentinel intersects the viewport', async () => {
    const loadOlderHistory = vi.fn().mockResolvedValue(undefined);
    render(<Harness hasOlderHistory={true} loadOlderHistory={loadOlderHistory} />);

    expect(observerCallbacks.length).toBeGreaterThan(0);
    observerCallbacks.forEach(cb => cb([{ isIntersecting: true }]));

    await waitFor(() => expect(loadOlderHistory).toHaveBeenCalledTimes(1));
  });

  it('ignores intersection entries that are not intersecting', async () => {
    const loadOlderHistory = vi.fn().mockResolvedValue(undefined);
    render(<Harness hasOlderHistory={true} loadOlderHistory={loadOlderHistory} />);

    observerCallbacks.forEach(cb => cb([{ isIntersecting: false }]));

    await new Promise(resolve => setTimeout(resolve, 0));
    expect(loadOlderHistory).not.toHaveBeenCalled();
  });

  it('keeps the visible message anchored after older history is prepended', async () => {
    const viewport = document.createElement('div');
    viewport.dataset['slot'] = 'aui_thread-viewport';
    let scrollTop = 40;
    Object.defineProperty(viewport, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    Object.defineProperty(viewport, 'scrollTo', {
      configurable: true,
      value: (options?: ScrollToOptions | number) => {
        if (typeof options === 'number') {
          viewport.scrollTop = options;
          return;
        }
        if (options?.top != null) viewport.scrollTop = options.top;
      },
    });
    viewport.getBoundingClientRect = () => ({
      top: 0,
      bottom: 400,
      left: 0,
      right: 320,
      width: 320,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const anchor = document.createElement('div');
    anchor.dataset['rowKey'] = 'message:visible';
    let anchorTop = 40;
    anchor.getBoundingClientRect = () => {
      const top = anchorTop - viewport.scrollTop;
      return {
        top,
        bottom: top + 160,
        left: 0,
        right: 320,
        width: 320,
        height: 160,
        x: 0,
        y: top,
        toJSON: () => ({}),
      };
    };

    const loadOlderHistory = vi.fn().mockImplementation(async () => {
      // Prepend older rows, including a later measurement that grows them past the estimate.
      anchorTop = 240;
      Object.defineProperty(viewport, 'scrollHeight', { configurable: true, get: () => 720 });
    });

    Object.defineProperty(viewport, 'scrollHeight', { configurable: true, get: () => 600 });
    document.body.append(viewport);
    render(<Harness hasOlderHistory={true} loadOlderHistory={loadOlderHistory} />, { container: viewport });
    viewport.append(anchor);

    observerCallbacks.forEach(cb => cb([{ isIntersecting: true }]));
    await waitFor(() => expect(loadOlderHistory).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(viewport.scrollTop).toBe(240));
    expect(anchorTop - viewport.scrollTop).toBe(0);
    viewport.remove();
  });

  it('does not restore a stale history anchor after the loader unmounts', async () => {
    const viewport = document.createElement('div');
    viewport.dataset['slot'] = 'aui_thread-viewport';
    let scrollTop = 40;
    Object.defineProperty(viewport, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    Object.defineProperty(viewport, 'scrollTo', {
      configurable: true,
      value: (options?: ScrollToOptions | number) => {
        if (typeof options === 'number') {
          viewport.scrollTop = options;
          return;
        }
        if (options?.top != null) viewport.scrollTop = options.top;
      },
    });
    viewport.getBoundingClientRect = () => ({
      top: 0,
      bottom: 400,
      left: 0,
      right: 320,
      width: 320,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    let resolveLoad: (() => void) | undefined;
    const loadOlderHistory = vi.fn().mockImplementation(
      () =>
        new Promise<void>(resolve => {
          resolveLoad = resolve;
        }),
    );

    Object.defineProperty(viewport, 'scrollHeight', { configurable: true, get: () => 600 });
    document.body.append(viewport);
    const view = render(<Harness hasOlderHistory={true} loadOlderHistory={loadOlderHistory} />, {
      container: viewport,
    });

    observerCallbacks.forEach(cb => cb([{ isIntersecting: true }]));
    await waitFor(() => expect(loadOlderHistory).toHaveBeenCalledTimes(1));
    view.unmount();
    Object.defineProperty(viewport, 'scrollHeight', { configurable: true, get: () => 900 });
    resolveLoad?.();
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(viewport.scrollTop).toBe(40);
    viewport.remove();
  });
});
