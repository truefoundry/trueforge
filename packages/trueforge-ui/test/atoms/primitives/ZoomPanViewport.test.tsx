import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { ZoomPanViewport } from '@/atoms/primitives/ZoomPanViewport.js';

function renderViewport() {
  render(
    <ZoomPanViewport contentSize={{ width: 100, height: 50 }} maxZoom={2}>
      <span>content</span>
    </ZoomPanViewport>,
  );
  const content = screen.getByText('content').parentElement;
  if (!content) throw new Error('content wrapper missing');
  return content;
}

// jsdom has no PointerEvent, so pointerId and coordinates would be dropped from fired events.
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}

describe('ZoomPanViewport', () => {
  beforeAll(() => {
    vi.stubGlobal('PointerEvent', TestPointerEvent);
    // jsdom has no layout, and the viewport hides content until its frame has a size.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  });

  it('zooms with the controls, clamps to the max, and resets', () => {
    const content = renderViewport();
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('100%');

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('125%');
    expect(content.style.transform).toContain('scale(1.25)');

    for (let i = 0; i < 5; i += 1) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('200%');

    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('100%');
  });

  it('pans while dragging and supports keyboard shortcuts', () => {
    const content = renderViewport();
    const frame = screen.getByRole('group', { name: 'Zoomable preview' });
    frame.setPointerCapture = () => undefined;

    fireEvent.pointerDown(frame, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(frame, { pointerId: 1, clientX: 30, clientY: 25 });
    fireEvent.pointerUp(frame, { pointerId: 1 });
    expect(content.style.transform).toContain('translate(20px, 15px)');

    fireEvent.keyDown(frame, { key: '+' });
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('125%');
    fireEvent.keyDown(frame, { key: '0' });
    expect(content.style.transform).toContain('translate(0px, 0px)');
  });

  it('normalizes line-mode wheel deltas so Firefox mouse wheels zoom by a sensible step', () => {
    renderViewport();
    const frame = screen.getByRole('group', { name: 'Zoomable preview' });

    fireEvent.wheel(frame, { deltaY: -3, deltaMode: 1 });
    // 3 lines are 48px, so about exp(0.096), not the ~0.6% a raw 3px delta would give.
    expect(Number(screen.getByRole('button', { name: 'Reset zoom' }).textContent?.replace('%', ''))).toBeGreaterThan(
      105,
    );
  });

  it('stays hidden while a closed dialog gives the frame no size, then fits once it is observed', () => {
    let notifyResize: () => void = () => undefined;
    class ResizeObserverProbe implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        notifyResize = () => callback([], this);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    const originalObserver = globalThis.ResizeObserver;
    const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get');
    const clientHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get');
    vi.stubGlobal('ResizeObserver', ResizeObserverProbe);
    try {
      clientWidth.mockReturnValue(0);
      clientHeight.mockReturnValue(0);
      const content = renderViewport();
      expect(content.style.visibility).toBe('hidden');

      // The dialog opens: the frame now has layout, and the observer reports it.
      clientWidth.mockReturnValue(50);
      clientHeight.mockReturnValue(25);
      act(() => notifyResize());
      expect(content.style.visibility).toBe('visible');
      expect(content.style.transform).toContain('scale(0.5)');
    } finally {
      clientWidth.mockReturnValue(800);
      clientHeight.mockReturnValue(600);
      vi.stubGlobal('ResizeObserver', originalObserver);
    }
  });
});
