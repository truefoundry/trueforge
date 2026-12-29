// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useStickyBottomScroll } from '@/hooks/useStickyBottomScroll.js';

describe('useStickyBottomScroll', () => {
  it('stays unpinned when content updates and following resumes right after unpin', () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 400 });
    el.scrollTop = 600;

    const { result, rerender } = renderHook(props => useStickyBottomScroll({ enabled: true, ...props }), {
      initialProps: { follow: false, content: 0 },
    });
    act(() => result.current.scrollRef(el));
    expect(result.current.showScrollToBottom).toBe(false);

    act(() => result.current.unpin());
    el.scrollTop = 580;
    act(() => result.current.onScroll());
    rerender({ follow: false, content: 1 });
    expect(result.current.showScrollToBottom).toBe(true);

    rerender({ follow: true, content: 2 });
    expect(el.scrollTop).toBe(580);
    expect(result.current.showScrollToBottom).toBe(true);

    act(() => result.current.scrollToBottom());
    expect(el.scrollTop).toBe(1000);
    expect(result.current.showScrollToBottom).toBe(false);
  });

  it('repins a short session once scrolling to the top finishes near the bottom', () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 450 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 400 });
    el.scrollTop = 50;

    const { result } = renderHook(() => useStickyBottomScroll({ enabled: true, follow: false, content: 0 }));
    act(() => result.current.scrollRef(el));
    act(() => result.current.unpin());
    expect(result.current.showScrollToBottom).toBe(true);

    el.scrollTop = 0;
    act(() => result.current.onScroll());
    expect(result.current.showScrollToBottom).toBe(false);
  });
});
