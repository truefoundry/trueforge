const MESSAGE_SELECTOR = '[data-message-id]';
const THREAD_CONTENT_SELECTOR = '[data-slot="aui_thread-content"]';
const VIRTUAL_LIST_SELECTOR = '[data-slot="virtual-list"]';
/** Keep correcting while prepended virtual rows replace their estimated heights. */
const HOLD_MS = 800;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Spacebar']);

export type HistoryScrollAnchor = {
  messageId: string;
  offsetPx: number;
};

export type HistoryScrollFallback = {
  prevScrollHeight: number;
  prevScrollTop: number;
};

function isRootThreadMessage(element: HTMLElement): boolean {
  return element.parentElement?.closest(MESSAGE_SELECTOR) == null;
}

function readMessageId(element: HTMLElement): string | null {
  const messageId = element.dataset['messageId'];
  return messageId != null && messageId !== '' ? messageId : null;
}

function rootMessageElements(viewport: HTMLElement): HTMLElement[] {
  return [...viewport.querySelectorAll(MESSAGE_SELECTOR)].filter(
    (node): node is HTMLElement => node instanceof HTMLElement && isRootThreadMessage(node),
  );
}

function findRootMessageElement(viewport: HTMLElement, messageId: string): HTMLElement | null {
  for (const element of rootMessageElements(viewport)) {
    if (readMessageId(element) === messageId) return element;
  }
  return null;
}

function messageOffsetPx(viewport: HTMLElement, element: HTMLElement): number {
  return element.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
}

function intersectsViewport(viewport: HTMLElement, element: HTMLElement): boolean {
  const viewportRect = viewport.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  return rect.bottom > viewportRect.top && rect.top < viewportRect.bottom;
}

function scrollViewportTo(viewport: HTMLElement, top: number): void {
  viewport.scrollTo({ top, behavior: 'instant' });
}

/** Topmost root message still on screen, used as the history-prepend scroll anchor. */
export function captureHistoryScrollAnchor(viewport: HTMLElement): HistoryScrollAnchor | null {
  for (const element of rootMessageElements(viewport)) {
    const messageId = readMessageId(element);
    if (messageId == null || !intersectsViewport(viewport, element)) continue;
    return { messageId, offsetPx: messageOffsetPx(viewport, element) };
  }
  return null;
}

/**
 * Puts the captured message back at the same viewport offset. When that row is
 * not mounted yet, falls back to the scrollHeight delta so estimated prepends
 * still move the viewport close enough for the row to remount.
 */
export function restoreHistoryScrollAnchor({
  viewport,
  anchor,
  fallback,
  allowFallback = true,
}: {
  viewport: HTMLElement;
  anchor: HistoryScrollAnchor | null;
  fallback: HistoryScrollFallback;
  allowFallback?: boolean;
}): boolean {
  if (anchor != null) {
    const element = findRootMessageElement(viewport, anchor.messageId);
    if (element != null) {
      const delta = messageOffsetPx(viewport, element) - anchor.offsetPx;
      if (delta !== 0) scrollViewportTo(viewport, viewport.scrollTop + delta);
      return true;
    }
  }
  if (!allowFallback) return false;
  const delta = viewport.scrollHeight - fallback.prevScrollHeight;
  if (delta > 0) scrollViewportTo(viewport, fallback.prevScrollTop + delta);
  return false;
}

function observeAnchorLayout({
  viewport,
  anchor,
  onChange,
}: {
  viewport: HTMLElement;
  anchor: HistoryScrollAnchor | null;
  onChange: () => void;
}): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  const observer = new ResizeObserver(() => {
    onChange();
  });
  observer.observe(viewport);
  const content = viewport.querySelector(THREAD_CONTENT_SELECTOR);
  if (content instanceof HTMLElement) observer.observe(content);
  const list = viewport.querySelector(VIRTUAL_LIST_SELECTOR);
  if (list instanceof HTMLElement) observer.observe(list);
  for (const child of viewport.children) {
    if (child instanceof HTMLElement) observer.observe(child);
  }
  if (anchor != null) {
    const anchored = findRootMessageElement(viewport, anchor.messageId);
    if (anchored != null) observer.observe(anchored);
  }
  return () => observer.disconnect();
}

/**
 * Re-applies the history anchor while prepended rows measure. This happens when
 * virtualized estimates are replaced by real heights, which would otherwise
 * shift the message the user was reading.
 */
export function holdHistoryScrollAnchor({
  viewport,
  anchor,
  fallback,
}: {
  viewport: HTMLElement;
  anchor: HistoryScrollAnchor | null;
  fallback: HistoryScrollFallback;
}): () => void {
  let stopped = false;
  let frameId = 0;
  let framesLeft = 12;
  let disconnect = () => {};
  let timeoutId = 0;
  let expectedScrollTop = viewport.scrollTop;

  const apply = () => {
    if (stopped) return;
    // If measurement unmounts the anchored virtual row, keep the height fallback
    // so the viewport can move back far enough for that row to remount.
    restoreHistoryScrollAnchor({
      viewport,
      anchor,
      fallback,
    });
    expectedScrollTop = viewport.scrollTop;
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    viewport.removeEventListener('wheel', stop);
    viewport.removeEventListener('touchmove', stop);
    viewport.removeEventListener('pointerdown', stop);
    viewport.removeEventListener('scroll', onScroll);
    window.removeEventListener('keydown', onKeyDown);
    disconnect();
    window.clearTimeout(timeoutId);
    if (frameId !== 0) window.cancelAnimationFrame(frameId);
  };

  const onScroll = () => {
    if (stopped) return;
    // Programmatic restore also fires scroll; only a moved viewport means the
    // user took over with the keyboard, scrollbar, or another scroller.
    if (Math.abs(viewport.scrollTop - expectedScrollTop) > 1) stop();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (SCROLL_KEYS.has(event.key)) stop();
  };

  const tick = () => {
    apply();
    framesLeft -= 1;
    if (!stopped && framesLeft > 0) {
      frameId = window.requestAnimationFrame(tick);
    }
  };

  apply();
  viewport.addEventListener('wheel', stop, { passive: true });
  viewport.addEventListener('touchmove', stop, { passive: true });
  viewport.addEventListener('pointerdown', stop, { passive: true });
  viewport.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('keydown', onKeyDown);
  disconnect = observeAnchorLayout({ viewport, anchor, onChange: apply });
  timeoutId = window.setTimeout(stop, HOLD_MS);
  frameId = window.requestAnimationFrame(tick);
  return stop;
}
