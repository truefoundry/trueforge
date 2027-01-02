/**
 * jsdom has no layout. Reports a fixed scroll-root viewport and a fixed height for
 * virtualized rows (elements carrying `data-index`) so the visible window is computable.
 */
export function stubElementLayout({ viewportHeight, rowHeight }: { viewportHeight: number; rowHeight: number }) {
  const isRow = (element: HTMLElement) => element.dataset['index'] !== undefined;

  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return isRow(this) ? rowHeight : viewportHeight;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return isRow(this) ? rowHeight : viewportHeight;
    },
  });
  // The virtualizer clamps scroll targets to the scrollable range, which jsdom reports as zero.
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 1_000_000 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 600 });
  // assistant-ui's viewport auto-scroll calls scrollTo, which jsdom does not implement.
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: () => {} });

  return () => {
    for (const property of ['clientHeight', 'offsetHeight', 'scrollHeight', 'clientWidth', 'offsetWidth', 'scrollTo']) {
      Reflect.deleteProperty(HTMLElement.prototype, property);
    }
  };
}
