// @vitest-environment jsdom
import { AssistantRuntimeProvider, useExternalStoreRuntime, type ThreadMessageLike } from '@assistant-ui/react';
import { act, render, screen, waitFor } from '@testing-library/react';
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
  threadId = 'thread-1',
  hasOlderHistory,
  isLoading = false,
  isLoadingOlderHistory = false,
  loadOlderHistory = async () => {},
  viewportRef,
}: {
  threadId?: string;
  hasOlderHistory: boolean;
  isLoading?: boolean;
  isLoadingOlderHistory?: boolean;
  loadOlderHistory?: () => Promise<void>;
  viewportRef?: (el: HTMLDivElement | null) => void;
}) {
  const messages: ThreadMessageLike[] = [];
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    isLoading,
    convertMessage: (m: ThreadMessageLike) => m,
    onNew: async () => {},
    adapters: {
      threadList: {
        threadId,
        threads: [
          { id: 'thread-1', status: 'regular' },
          { id: 'thread-2', status: 'regular' },
        ],
      },
    },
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
      <div ref={viewportRef} data-slot="aui_thread-viewport">
        <HistoryLoaderContainer />
      </div>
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

  it('does not observe or load older history while the thread is still loading', async () => {
    const loadOlderHistory = vi.fn().mockResolvedValue(undefined);
    render(<Harness hasOlderHistory={true} isLoading={true} loadOlderHistory={loadOlderHistory} />);

    expect(observerCallbacks).toHaveLength(0);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(loadOlderHistory).not.toHaveBeenCalled();
  });

  it('reads live scrollTop after older history resolves even without an intermediate scroll event', async () => {
    let resolveLoad: (() => void) | undefined;
    const loadOlderHistory = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveLoad = resolve;
        }),
    );

    let scrollHeight = 2000;
    const clientHeight = 500;
    let scrollTop = 0;
    const scrollTo = vi.fn((optionsOrX?: ScrollToOptions | number, y?: number) => {
      if (typeof optionsOrX === 'number') {
        scrollTop = y ?? scrollTop;
      } else if (optionsOrX?.top != null) {
        scrollTop = optionsOrX.top;
      }
    });

    render(
      <Harness
        hasOlderHistory={true}
        loadOlderHistory={loadOlderHistory}
        viewportRef={el => {
          if (el == null) return;
          Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight });
          Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight });
          Object.defineProperty(el, 'scrollTop', {
            configurable: true,
            get: () => scrollTop,
            set: (v: number) => {
              scrollTop = v;
            },
          });
          Object.defineProperty(el, 'scrollTo', { configurable: true, value: scrollTo });
        }}
      />,
    );

    // Intersection triggers while scrollTop is still 0 (before scroll-to-bottom lands).
    observerCallbacks.forEach(cb => cb([{ isIntersecting: true }]));
    expect(loadOlderHistory).toHaveBeenCalledTimes(1);

    // Synchronous bottom pin moves scrollTop to 1500 without an async scroll event firing yet.
    scrollTop = 1500;
    scrollHeight = 5000;
    resolveLoad?.();

    await waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 4500, behavior: 'instant' });
    });
  });

  it('skips anchor restore when a post-commit bottom pin already scrolled to the bottom before rAF', async () => {
    let resolveLoad: (() => void) | undefined;
    const loadOlderHistory = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveLoad = resolve;
        }),
    );

    let scrollHeight = 2000;
    const clientHeight = 500;
    let scrollTop = 0;
    const scrollTo = vi.fn();

    render(
      <Harness
        hasOlderHistory={true}
        loadOlderHistory={loadOlderHistory}
        viewportRef={el => {
          if (el == null) return;
          Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight });
          Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight });
          Object.defineProperty(el, 'scrollTop', {
            configurable: true,
            get: () => scrollTop,
            set: (v: number) => {
              scrollTop = v;
            },
          });
          Object.defineProperty(el, 'scrollTo', { configurable: true, value: scrollTo });
        }}
      />,
    );

    observerCallbacks.forEach(cb => cb([{ isIntersecting: true }]));
    expect(loadOlderHistory).toHaveBeenCalledTimes(1);

    // Prepend resolves while scrollTop is still 0; then post-commit bottom pin moves scrollTop to 4500 before rAF.
    await act(async () => {
      resolveLoad?.();
      await Promise.resolve();
      scrollHeight = 5000;
      scrollTop = 4500;
      await new Promise(resolve => setTimeout(resolve, 25));
    });

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('skips scroll restoration if unmounted before older history finishes', async () => {
    let resolveLoad: (() => void) | undefined;
    const loadOlderHistory = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveLoad = resolve;
        }),
    );

    let scrollHeight = 2000;
    const scrollTo = vi.fn();

    const { unmount } = render(
      <Harness
        hasOlderHistory={true}
        loadOlderHistory={loadOlderHistory}
        viewportRef={el => {
          if (el == null) return;
          Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight });
          Object.defineProperty(el, 'scrollTo', { configurable: true, value: scrollTo });
        }}
      />,
    );

    observerCallbacks.forEach(cb => cb([{ isIntersecting: true }]));
    unmount();

    scrollHeight = 5000;
    resolveLoad?.();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('skips scroll restoration when switching sessions while older history is in flight', async () => {
    let resolveLoad: (() => void) | undefined;
    const loadOlderHistory = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveLoad = resolve;
        }),
    );

    let scrollHeight = 2000;
    const scrollTo = vi.fn();

    const { rerender } = render(
      <Harness
        threadId="thread-1"
        hasOlderHistory={true}
        loadOlderHistory={loadOlderHistory}
        viewportRef={el => {
          if (el == null) return;
          Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight });
          Object.defineProperty(el, 'scrollTo', { configurable: true, value: scrollTo });
        }}
      />,
    );

    observerCallbacks.forEach(cb => cb([{ isIntersecting: true }]));
    expect(loadOlderHistory).toHaveBeenCalledTimes(1);

    // Switch to thread-2 on the same mounted viewport before thread-1's load resolves.
    scrollHeight = 4500;
    rerender(
      <Harness
        threadId="thread-2"
        hasOlderHistory={false}
        loadOlderHistory={loadOlderHistory}
        viewportRef={el => {
          if (el == null) return;
          Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight });
          Object.defineProperty(el, 'scrollTo', { configurable: true, value: scrollTo });
        }}
      />,
    );

    await act(async () => {
      resolveLoad?.();
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
