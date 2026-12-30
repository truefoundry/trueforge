// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useThreadSwitchBottomScroll } from '@/hooks/useThreadSwitchBottomScroll.js';

function createViewport(initial: { scrollHeight: number; clientHeight: number; scrollTop?: number }) {
  const viewport = document.createElement('div');
  const wrapper = document.createElement('div');
  const content = document.createElement('div');
  content.setAttribute('data-slot', 'aui_thread-content');
  wrapper.appendChild(content);
  viewport.appendChild(wrapper);

  let scrollHeight = initial.scrollHeight;
  let clientHeight = initial.clientHeight;
  let scrollTop = initial.scrollTop ?? 0;

  Object.defineProperty(viewport, 'scrollHeight', {
    configurable: true,
    get: () => scrollHeight,
  });
  Object.defineProperty(viewport, 'clientHeight', {
    configurable: true,
    get: () => clientHeight,
  });
  Object.defineProperty(viewport, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      const maxTop = Math.max(0, scrollHeight - clientHeight);
      scrollTop = Math.max(0, Math.min(value, maxTop));
    },
  });

  return {
    viewport,
    content,
    setScrollHeight: (next: number) => {
      scrollHeight = next;
    },
    setClientHeight: (next: number) => {
      clientHeight = next;
    },
  };
}

describe('useThreadSwitchBottomScroll', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens unvisited sessions at the bottom, preserves scrolled-up position on idle revisits, and repins running revisits', () => {
    const { viewport, setScrollHeight } = createViewport({ scrollHeight: 2000, clientHeight: 500, scrollTop: 400 });

    const { result, rerender } = renderHook(
      (props: { threadId: string; enabled: boolean; pinToBottomOnRevisit?: boolean; contentKey: string }) =>
        useThreadSwitchBottomScroll(props),
      { initialProps: { threadId: 'session-a', enabled: true, pinToBottomOnRevisit: false, contentKey: '4:msg-4' } },
    );

    // First open of session A scrolls to bottom.
    act(() => result.current.viewportRef(viewport));
    expect(viewport.scrollTop).toBe(1500);

    // User scrolls up to the middle of session A — content updates must not yank them back.
    viewport.scrollTop = 600;
    act(() => {
      viewport.dispatchEvent(new Event('scroll'));
    });
    setScrollHeight(2400);
    rerender({ threadId: 'session-a', enabled: true, pinToBottomOnRevisit: false, contentKey: '5:msg-5' });
    expect(viewport.scrollTop).toBe(600);

    // First open of session B always opens at the bottom even though session A was scrolled up.
    setScrollHeight(3000);
    rerender({ threadId: 'session-b', enabled: true, pinToBottomOnRevisit: false, contentKey: '8:msg-8' });
    expect(viewport.scrollTop).toBe(2500);

    // Returning to visited, non-running session A restores where the user left it.
    setScrollHeight(2400);
    rerender({ threadId: 'session-a', enabled: true, pinToBottomOnRevisit: false, contentKey: '5:msg-5' });
    expect(viewport.scrollTop).toBe(600);

    // Returning to session B (which the user left at the bottom) keeps it at the bottom.
    setScrollHeight(3200);
    rerender({ threadId: 'session-b', enabled: true, pinToBottomOnRevisit: false, contentKey: '9:msg-9' });
    expect(viewport.scrollTop).toBe(2700);

    // Returning to visited session A while its turn is actively running pins back to the bottom.
    setScrollHeight(2800);
    rerender({ threadId: 'session-a', enabled: true, pinToBottomOnRevisit: true, contentKey: '6:msg-6' });
    expect(viewport.scrollTop).toBe(2300);
  });

  it('waits through skeleton loading on an uncached session and jumps to bottom once messages arrive', () => {
    const { viewport, setScrollHeight } = createViewport({ scrollHeight: 2000, clientHeight: 500, scrollTop: 1500 });

    const { result, rerender } = renderHook(
      (props: { threadId: string; enabled: boolean; contentKey: string }) => useThreadSwitchBottomScroll(props),
      { initialProps: { threadId: 'session-a', enabled: true, contentKey: '4:msg-4' } },
    );

    act(() => result.current.viewportRef(viewport));
    expect(viewport.scrollTop).toBe(1500);

    // Switch to session B while skeleton renders (short height collapses scrollTop to 0).
    setScrollHeight(300);
    viewport.scrollTop = 0;
    rerender({ threadId: 'session-b', enabled: false, contentKey: '0:' });
    act(() => {
      viewport.dispatchEvent(new Event('scroll'));
    });

    // Session B messages arrive — should immediately scroll to bottom.
    setScrollHeight(3200);
    rerender({ threadId: 'session-b', enabled: true, contentKey: '10:msg-10' });
    expect(viewport.scrollTop).toBe(2700);
  });

  it('follows async inner content growth via ResizeObserver until the user wheels up', () => {
    const resizeCallbacks: Array<() => void> = [];
    const observed = new Set<Element>();

    class ResizeObserverStub {
      private readonly cb: () => void;
      constructor(cb: () => void) {
        this.cb = cb;
        resizeCallbacks.push(cb);
      }
      observe(target: Element) {
        observed.add(target);
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);

    const { viewport, content, setScrollHeight } = createViewport({ scrollHeight: 1600, clientHeight: 500 });
    const { result } = renderHook(() =>
      useThreadSwitchBottomScroll({ threadId: 'session-a', enabled: true, contentKey: '3:msg-3' }),
    );

    act(() => result.current.viewportRef(viewport));
    expect(viewport.scrollTop).toBe(1100);
    expect(observed.has(content)).toBe(true);

    // Lazy content (OpenUI / images / code) expands the inner content height.
    setScrollHeight(2600);
    act(() => {
      resizeCallbacks.forEach(cb => cb());
    });
    expect(viewport.scrollTop).toBe(2100);

    // Upward wheel unpins so subsequent height changes do not jump back down.
    act(() => {
      viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -40 }));
    });
    viewport.scrollTop = 1000;
    setScrollHeight(3000);
    act(() => {
      resizeCallbacks.forEach(cb => cb());
    });
    expect(viewport.scrollTop).toBe(1000);
  });

  it('releases bottom pinning when unpin is called so approval-focus card expansion does not cancel scroll', () => {
    const resizeCallbacks: Array<() => void> = [];

    class ResizeObserverStub {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);

    const { viewport, setScrollHeight } = createViewport({ scrollHeight: 1600, clientHeight: 500 });
    const { result } = renderHook(() =>
      useThreadSwitchBottomScroll({ threadId: 'session-a', enabled: true, contentKey: '3:msg-3' }),
    );

    act(() => result.current.viewportRef(viewport));
    expect(viewport.scrollTop).toBe(1100);

    // Approval focus unpins before expanding tool cards and smooth-scrolling upward.
    act(() => result.current.unpin());
    setScrollHeight(2400);
    act(() => {
      resizeCallbacks.forEach(cb => cb());
    });
    expect(viewport.scrollTop).toBe(1100);
  });
});
