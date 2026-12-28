// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  captureHistoryScrollAnchor,
  holdHistoryScrollAnchor,
  restoreHistoryScrollAnchor,
} from '@/utils/historyScrollAnchor.js';

const VIEWPORT_HEIGHT = 400;

type LayoutMessage = {
  id: string;
  top: number;
  height: number;
  nested?: boolean;
};

function stubViewportLayout({
  viewport,
  messages,
  scrollHeight,
}: {
  viewport: HTMLElement;
  messages: LayoutMessage[];
  scrollHeight: () => number;
}) {
  Object.defineProperty(viewport, 'clientHeight', { configurable: true, get: () => VIEWPORT_HEIGHT });
  Object.defineProperty(viewport, 'scrollHeight', { configurable: true, get: scrollHeight });
  viewport.getBoundingClientRect = () => ({
    top: 0,
    bottom: VIEWPORT_HEIGHT,
    left: 0,
    right: 320,
    width: 320,
    height: VIEWPORT_HEIGHT,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });

  for (const message of messages) {
    const node = viewport.querySelector(`[data-message-id="${message.id}"]`);
    if (!(node instanceof HTMLElement)) throw new Error(`missing message ${message.id}`);
    node.getBoundingClientRect = () => {
      const top = message.top - viewport.scrollTop;
      return {
        top,
        bottom: top + message.height,
        left: 0,
        right: 320,
        width: 320,
        height: message.height,
        x: 0,
        y: top,
        toJSON: () => ({}),
      };
    };
  }
}

function renderViewport(messages: LayoutMessage[]) {
  const viewport = document.createElement('div');
  viewport.dataset['slot'] = 'aui_thread-viewport';
  let scrollTop = 0;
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

  for (const message of messages) {
    const node = document.createElement('div');
    node.dataset['messageId'] = message.id;
    if (message.nested) {
      const parent = viewport.querySelector('[data-message-id="parent"]');
      parent?.append(node);
    } else {
      viewport.append(node);
    }
  }
  document.body.append(viewport);
  return viewport;
}

describe('historyScrollAnchor', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('captures the topmost visible root message and ignores nested sub-agent messages', () => {
    const messages: LayoutMessage[] = [
      { id: 'older', top: 0, height: 120 },
      { id: 'visible', top: 120, height: 160 },
      { id: 'parent', top: 280, height: 200 },
      { id: 'nested', top: 300, height: 40, nested: true },
    ];
    const viewport = renderViewport(messages);
    viewport.scrollTop = 140;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 800 });

    expect(captureHistoryScrollAnchor(viewport)).toEqual({ messageId: 'visible', offsetPx: -20 });
  });

  it('restores the anchored message after prepend instead of trusting estimated scrollHeight', () => {
    const visible = { id: 'visible', top: 40, height: 160 };
    const later = { id: 'later', top: 200, height: 160 };
    const messages: LayoutMessage[] = [visible, later];
    const viewport = renderViewport(messages);
    viewport.scrollTop = 40;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 600 });

    const anchor = captureHistoryScrollAnchor(viewport);
    expect(anchor).toEqual({ messageId: 'visible', offsetPx: 0 });

    // Older rows were prepended with a short estimate, so a scrollHeight restore
    // would undershoot the real laid-out height of those rows.
    visible.top = 240;
    later.top = 400;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 720 });

    restoreHistoryScrollAnchor({
      viewport,
      anchor,
      fallback: { prevScrollHeight: 600, prevScrollTop: 40 },
    });

    expect(viewport.scrollTop).toBe(240);
    expect(visible.top - viewport.scrollTop).toBe(0);
  });

  it('falls back to the scrollHeight delta when the anchored message is unmounted', () => {
    const messages: LayoutMessage[] = [{ id: 'visible', top: 40, height: 160 }];
    const viewport = renderViewport(messages);
    viewport.scrollTop = 40;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 600 });

    const anchor = captureHistoryScrollAnchor(viewport);
    viewport.replaceChildren();
    stubViewportLayout({ viewport, messages: [], scrollHeight: () => 900 });

    restoreHistoryScrollAnchor({
      viewport,
      anchor,
      fallback: { prevScrollHeight: 600, prevScrollTop: 40 },
    });

    expect(viewport.scrollTop).toBe(340);
  });

  it('keeps the anchored message in place when prepended rows grow after measurement', () => {
    const visible = { id: 'visible', top: 80, height: 160 };
    const messages: LayoutMessage[] = [visible];
    const viewport = renderViewport(messages);
    viewport.scrollTop = 80;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 500 });
    const anchor = captureHistoryScrollAnchor(viewport);

    const observers: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class implements ResizeObserver {
        constructor(private readonly callback: ResizeObserverCallback) {
          observers.push(() => this.callback([], this));
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );

    const stop = holdHistoryScrollAnchor({
      viewport,
      anchor,
      fallback: { prevScrollHeight: 500, prevScrollTop: 80 },
    });

    visible.top = 200;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 620 });
    restoreHistoryScrollAnchor({
      viewport,
      anchor,
      fallback: { prevScrollHeight: 500, prevScrollTop: 80 },
    });
    expect(viewport.scrollTop).toBe(200);

    visible.top = 280;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 700 });
    observers.forEach(notify => notify());

    expect(viewport.scrollTop).toBe(280);
    stop();
  });

  it('stops restoring after keyboard or scrollbar scrolling', () => {
    const visible = { id: 'visible', top: 80, height: 160 };
    const messages: LayoutMessage[] = [visible];
    const viewport = renderViewport(messages);
    viewport.scrollTop = 80;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 500 });
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class implements ResizeObserver {
        constructor(private readonly callback: ResizeObserverCallback) {
          observers.push(() => this.callback([], this));
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );

    const stop = holdHistoryScrollAnchor({
      viewport,
      anchor: captureHistoryScrollAnchor(viewport),
      fallback: { prevScrollHeight: 500, prevScrollTop: 80 },
    });

    viewport.scrollTop = 180;
    viewport.dispatchEvent(new Event('scroll'));
    visible.top = 280;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 700 });
    observers.forEach(notify => notify());

    expect(viewport.scrollTop).toBe(180);
    stop();
  });

  it('keeps correcting while the user types or clicks without scrolling', () => {
    const visible = { id: 'visible', top: 80, height: 160 };
    const messages: LayoutMessage[] = [visible];
    const viewport = renderViewport(messages);
    viewport.scrollTop = 80;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 500 });
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class implements ResizeObserver {
        constructor(private readonly callback: ResizeObserverCallback) {
          observers.push(() => this.callback([], this));
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );

    const stop = holdHistoryScrollAnchor({
      viewport,
      anchor: captureHistoryScrollAnchor(viewport),
      fallback: { prevScrollHeight: 500, prevScrollTop: 80 },
    });

    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    viewport.dispatchEvent(new Event('pointerdown'));
    visible.top = 280;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 700 });
    observers.forEach(notify => notify());

    expect(viewport.scrollTop).toBe(280);
    stop();
  });

  it('keeps correcting after measurement unmounts the anchored message', () => {
    const visible = { id: 'visible', top: 80, height: 160 };
    const messages: LayoutMessage[] = [visible];
    const viewport = renderViewport(messages);
    viewport.scrollTop = 80;
    stubViewportLayout({ viewport, messages, scrollHeight: () => 500 });
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class implements ResizeObserver {
        constructor(private readonly callback: ResizeObserverCallback) {
          observers.push(() => this.callback([], this));
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );

    const stop = holdHistoryScrollAnchor({
      viewport,
      anchor: captureHistoryScrollAnchor(viewport),
      fallback: { prevScrollHeight: 500, prevScrollTop: 80 },
    });

    viewport.replaceChildren();
    stubViewportLayout({ viewport, messages: [], scrollHeight: () => 700 });
    observers.forEach(notify => notify());

    expect(viewport.scrollTop).toBe(280);
    stop();
  });
});
