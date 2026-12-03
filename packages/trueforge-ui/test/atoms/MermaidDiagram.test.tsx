// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clampMermaidManualScale,
  clampMermaidScale,
  getMermaidFitScale,
  getMermaidInlineHeightPx,
  MERMAID_ZOOM_MAX,
  MERMAID_ZOOM_MIN,
  MermaidDiagram,
  sanitizeMermaidSource,
  stripMermaidDiagramColors,
} from '@/atoms/MermaidDiagram.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';

const mermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: {
    initialize: mermaidMocks.initialize,
    render: mermaidMocks.render,
  },
}));

const TEST_SVG =
  '<svg viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg">' +
  '<g class="node"><rect x="0" y="0" width="80" height="40"></rect><text x="4" y="20">A</text></g></svg>';

const VIEWPORT_WIDTH = 400;
const VIEWPORT_HEIGHT = 200;

class MockResizeObserver implements ResizeObserver {
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe(target: Element) {
    const entry: ResizeObserverEntry = {
      target,
      contentRect: {
        width: VIEWPORT_WIDTH,
        height: VIEWPORT_HEIGHT,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        bottom: VIEWPORT_HEIGHT,
        right: VIEWPORT_WIDTH,
        toJSON: () => ({}),
      },
      borderBoxSize: [],
      contentBoxSize: [],
      devicePixelContentBoxSize: [],
    };
    this.callback([entry], this);
  }

  unobserve() {}

  disconnect() {}
}

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

function renderDiagram(code = 'graph TD\n  A-->B', darkTheme = false) {
  return render(
    <SlotsProvider>
      <MermaidDiagram code={code} darkTheme={darkTheme} />
    </SlotsProvider>,
  );
}

async function renderReadyDiagram(code?: string, darkTheme = false) {
  const result = renderDiagram(code, darkTheme);
  await screen.findByTestId('aui-mermaid-zoom-percent');
  await waitFor(() => {
    expect(screen.getByTestId('aui-mermaid-svg').querySelector('svg')).not.toBeNull();
  });
  return result;
}

function zoomPercent(): string {
  return screen.getByTestId('aui-mermaid-zoom-percent').textContent ?? '';
}

/** jsdom has no PointerEvent constructor, so dispatch a MouseEvent carrying pointerId. */
function dispatchPointer(
  el: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  init: { pointerId: number; clientX: number; clientY: number },
) {
  const event = new MouseEvent(type, { bubbles: true, clientX: init.clientX, clientY: init.clientY });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId });
  fireEvent(el, event);
}

describe('sanitizeMermaidSource', () => {
  it('strips init frontmatter, click directives, and HTML sinks', () => {
    const raw = [
      '%%{init: {"securityLevel": "loose", "flowchart": {"htmlLabels": true}}}%%',
      'graph TD',
      '  A["hi"]',
      '  click A href "https://evil.example" "tooltip"',
      '  B["<img src=\\"https://evil.example/x.png\\">"]',
    ].join('\n');

    const safe = sanitizeMermaidSource(raw);
    expect(safe).not.toMatch(/securityLevel/);
    expect(safe).not.toMatch(/htmlLabels/);
    expect(safe).not.toMatch(/^\s*click\s+/m);
    expect(safe).not.toMatch(/<img/i);
    expect(safe).not.toMatch(/https:\/\/evil\.example/);
    expect(safe).toContain('graph TD');
    expect(safe).toContain('A["hi"]');
  });

  it('strips YAML frontmatter config so it cannot inject CSS or re-enable HTML labels', () => {
    const raw = [
      '---',
      'title: Quarterly flow',
      'config:',
      '  themeCSS: ".node rect { fill: url(https://evil.example/track.png) }"',
      '  flowchart:',
      '    htmlLabels: true',
      '---',
      'graph TD',
      '  A-->B',
    ].join('\n');

    const safe = sanitizeMermaidSource(raw);
    expect(safe).not.toMatch(/themeCSS/);
    expect(safe).not.toMatch(/htmlLabels/);
    expect(safe).not.toMatch(/https:\/\/evil\.example/);
    expect(safe).not.toContain('title:');
    expect(safe.trimStart()).toMatch(/^graph TD/);
    expect(safe).toContain('A-->B');
  });

  it('strips indented YAML frontmatter with CRLF line endings', () => {
    const raw = ['  ---', '  config:', '    flowchart:', '      htmlLabels: true', '  ---', 'graph TD', '  A-->B'].join(
      '\r\n',
    );

    const safe = sanitizeMermaidSource(raw);
    expect(safe).not.toMatch(/htmlLabels/);
    expect(safe).not.toContain('config:');
    expect(safe).toContain('graph TD');
    expect(safe).toContain('A-->B');
  });

  it('keeps diagram syntax that only looks like a frontmatter delimiter after the first line', () => {
    const safe = sanitizeMermaidSource('graph TD\n  A --- B');
    expect(safe).toContain('A --- B');
  });
});

describe('stripMermaidDiagramColors', () => {
  it('removes style, classDef, and linkStyle colour directives only', () => {
    const code = [
      'flowchart TD',
      '  A --> B',
      '  classDef hot fill:#ff0000,stroke:#00ff00',
      '  class A hot',
      '  style B fill:#ffff00',
      '  linkStyle 0 stroke:#ff0000',
    ].join('\n');
    const stripped = stripMermaidDiagramColors(code);
    expect(stripped).not.toContain('classDef');
    expect(stripped).not.toContain('style B');
    expect(stripped).not.toContain('linkStyle');
    expect(stripped).toContain('class A hot');
    expect(stripped).toContain('A --> B');
  });
});

describe('mermaid zoom math', () => {
  it('clamps scale to 25%..400%', () => {
    expect(clampMermaidScale(0.01)).toBe(MERMAID_ZOOM_MIN);
    expect(clampMermaidScale(99)).toBe(MERMAID_ZOOM_MAX);
    expect(clampMermaidScale(1)).toBe(1);
  });

  it('never lifts a sub-25% fitted scale up to the manual floor', () => {
    // Zooming out from a 5% fit stays at the fit instead of snapping to 25%.
    expect(clampMermaidManualScale({ nextScale: 0.04, currentScale: 0.05 })).toBe(0.05);
    // Zooming in from a fitted scale climbs gradually, not straight to 25%.
    expect(clampMermaidManualScale({ nextScale: 0.0625, currentScale: 0.05 })).toBe(0.0625);
    // From inside the range, the usual 25%..400% limits apply.
    expect(clampMermaidManualScale({ nextScale: 0.01, currentScale: 1 })).toBe(MERMAID_ZOOM_MIN);
    expect(clampMermaidManualScale({ nextScale: 99, currentScale: 1 })).toBe(MERMAID_ZOOM_MAX);
  });

  it('fits the whole diagram inside the viewport', () => {
    expect(getMermaidFitScale({ viewportWidth: 400, viewportHeight: 100, naturalWidth: 200, naturalHeight: 100 })).toBe(
      1,
    );
    expect(getMermaidFitScale({ viewportWidth: 100, viewportHeight: 100, naturalWidth: 200, naturalHeight: 100 })).toBe(
      0.5,
    );
    // Fit may shrink below the 25% manual-zoom floor so huge diagrams stay in view.
    expect(
      getMermaidFitScale({ viewportWidth: 100, viewportHeight: 100, naturalWidth: 2000, naturalHeight: 100 }),
    ).toBe(0.05);
  });

  it('caps the inline height at 28rem (448px)', () => {
    expect(getMermaidInlineHeightPx({ naturalWidth: 200, naturalHeight: 100, containerWidth: 400 })).toBe(100);
    expect(getMermaidInlineHeightPx({ naturalWidth: 100, naturalHeight: 900, containerWidth: 400 })).toBe(448);
    expect(getMermaidInlineHeightPx({ naturalWidth: 800, naturalHeight: 100, containerWidth: 400 })).toBe(50);
  });
});

describe('MermaidDiagram', () => {
  const writeText = vi.fn(() => Promise.resolve());
  let lastDownloadBlob: Blob | null = null;
  const createObjectURL = vi.fn((blob: Blob) => {
    lastDownloadBlob = blob;
    return 'blob:mermaid';
  });
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    writeText.mockClear();
    lastDownloadBlob = null;
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    mermaidMocks.initialize.mockClear();
    mermaidMocks.render.mockReset();
    mermaidMocks.render.mockImplementation((_id: string, code: string) => {
      if (code.includes('invalid')) {
        return Promise.reject(new Error('Parse error on line 1'));
      }
      if (code.includes('huge')) {
        return Promise.resolve({
          svg: '<svg viewBox="0 0 2000 100" xmlns="http://www.w3.org/2000/svg"><g class="node"><rect x="0" y="0" width="80" height="40"></rect></g></svg>',
          bindFunctions: undefined,
        });
      }
      return Promise.resolve({ svg: TEST_SVG, bindFunctions: undefined });
    });
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      writable: true,
      value: MockResizeObserver,
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value: function showModal(this: HTMLDialogElement) {
        this.open = true;
      },
    });
    Object.defineProperty(HTMLDialogElement.prototype, 'close', {
      configurable: true,
      value: function close(this: HTMLDialogElement) {
        this.open = false;
        this.dispatchEvent(new Event('close'));
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalShowModal === undefined) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    } else {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal);
    }
    if (originalClose === undefined) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    } else {
      Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
    }
  });

  it('renders the diagram with toolbar and zoom controls once ready', async () => {
    await renderReadyDiagram();

    expect(screen.getByTestId('aui-mermaid-diagram')).toHaveAttribute('data-view', 'preview');
    expect(screen.getByTestId('aui-mermaid-preview')).toBeInTheDocument();
    expect(screen.getByTestId('aui-mermaid-svg').querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Show source' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy source' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download SVG' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Maximize' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fit to screen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toBeInTheDocument();
    // Fitted into the 400x100 inline box, the 200x100 diagram starts at 100%.
    expect(zoomPercent()).toBe('100%');
    expect(mermaidMocks.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ securityLevel: 'strict', flowchart: { useMaxWidth: false, htmlLabels: false } }),
    );
  });

  it('uses a fresh render id for every render', async () => {
    const { rerender } = render(
      <SlotsProvider>
        <MermaidDiagram code={'graph TD\n  A-->B'} />
      </SlotsProvider>,
    );
    await screen.findByTestId('aui-mermaid-zoom-percent');

    rerender(
      <SlotsProvider>
        <MermaidDiagram code={'graph TD\n  A-->C'} darkTheme />
      </SlotsProvider>,
    );
    await screen.findByTestId('aui-mermaid-zoom-percent');

    const ids = mermaidMocks.render.mock.calls.map(call => call[0]);
    expect(ids.length).toBeGreaterThan(1);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('shows a loading state while mermaid renders', () => {
    mermaidMocks.render.mockImplementation(() => new Promise(() => undefined));
    renderDiagram();
    expect(screen.getByTestId('aui-mermaid-loading')).toBeInTheDocument();
  });

  it('shows an error state instead of crashing on invalid mermaid', async () => {
    renderDiagram('invalid diagram');
    expect(await screen.findByTestId('aui-mermaid-error')).toHaveTextContent('Parse error on line 1');
    expect(screen.queryByTestId('aui-mermaid-svg')).not.toBeInTheDocument();
  });

  it('zooms in by x1.25 steps and shows the current percent', async () => {
    await renderReadyDiagram();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoomPercent()).toBe('125%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoomPercent()).toBe('156%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(zoomPercent()).toBe('125%');
  });

  it('clamps zoom at 400% and 25%', async () => {
    await renderReadyDiagram();

    for (let i = 0; i < 10; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    }
    expect(zoomPercent()).toBe('400%');
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();

    for (let i = 0; i < 20; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    }
    expect(zoomPercent()).toBe('25%');
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
  });

  it('keeps the inline box height fixed while zooming', async () => {
    await renderReadyDiagram();
    const preview = screen.getByTestId('aui-mermaid-preview');
    // 200x100 diagram in a 400px-wide box: natural height 100px = 6.25rem.
    expect(preview.style.height).toBe('6.25rem');

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoomPercent()).toBe('156%');
    expect(screen.getByTestId('aui-mermaid-preview').style.height).toBe('6.25rem');
  });

  it('resets to 100% from the reset button and from the percent label', async () => {
    await renderReadyDiagram();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoomPercent()).toBe('125%');
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
    expect(zoomPercent()).toBe('100%');

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoomPercent()).toBe('125%');
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom to 100%' }));
    expect(zoomPercent()).toBe('100%');
  });

  it('fits the whole diagram back into the viewport', async () => {
    await renderReadyDiagram();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoomPercent()).toBe('156%');

    fireEvent.click(screen.getByRole('button', { name: 'Fit to screen' }));
    expect(zoomPercent()).toBe('100%');
    const transform = screen.getByTestId('aui-mermaid-transform');
    expect(transform.style.transform).toContain('scale(1)');
  });

  it('lets touch scroll the thread until the diagram is pannable', async () => {
    await renderReadyDiagram();
    const preview = screen.getByTestId('aui-mermaid-preview');
    expect(preview.className).toContain('touch-pan-y');
    expect(preview.className).not.toContain('touch-none');

    for (let i = 0; i < 8; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    }
    expect(zoomPercent()).toBe('400%');
    expect(screen.getByTestId('aui-mermaid-preview').className).toContain('touch-none');
  });

  it('pans by dragging when the diagram is larger than the viewport', async () => {
    await renderReadyDiagram();
    const preview = screen.getByTestId('aui-mermaid-preview');

    for (let i = 0; i < 8; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    }
    expect(zoomPercent()).toBe('400%');
    const before = screen.getByTestId('aui-mermaid-transform').style.transform;
    // Centred at 400%: 800x400 diagram in a 400x100 box.
    expect(before).toContain('translate(-200px, -150px)');

    dispatchPointer(preview, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 50 });
    dispatchPointer(preview, 'pointermove', { pointerId: 1, clientX: 80, clientY: 40 });
    dispatchPointer(preview, 'pointerup', { pointerId: 1, clientX: 80, clientY: 40 });

    expect(screen.getByTestId('aui-mermaid-transform').style.transform).toContain('translate(-220px, -160px)');
  });

  it('does not snap up on Ctrl+wheel zoom-out when fitted below 25%', async () => {
    await renderReadyDiagram('huge flowchart');
    const preview = screen.getByTestId('aui-mermaid-preview');
    // 2000x100 diagram in a 400px box fits at 20%, below the manual floor.
    await waitFor(() => {
      expect(zoomPercent()).toBe('20%');
    });

    fireEvent.wheel(preview, { deltaY: 100, ctrlKey: true });
    expect(zoomPercent()).toBe('20%');

    fireEvent.wheel(preview, { deltaY: -100, ctrlKey: true });
    expect(Number.parseInt(zoomPercent(), 10)).toBeGreaterThan(20);
  });

  it('zooms on Ctrl+wheel but leaves plain wheel alone', async () => {
    await renderReadyDiagram();
    const preview = screen.getByTestId('aui-mermaid-preview');

    fireEvent.wheel(preview, { deltaY: -100 });
    expect(zoomPercent()).toBe('100%');

    fireEvent.wheel(preview, { deltaY: -100, ctrlKey: true });
    expect(zoomPercent()).not.toBe('100%');
    expect(Number.parseInt(zoomPercent(), 10)).toBeGreaterThan(100);
  });

  it('switches between preview and source', async () => {
    await renderReadyDiagram();

    fireEvent.click(screen.getByRole('button', { name: 'Show source' }));
    expect(screen.getByTestId('aui-mermaid-diagram')).toHaveAttribute('data-view', 'source');
    expect(screen.getByTestId('aui-mermaid-source')).toBeInTheDocument();
    expect(screen.getByTestId('aui-syntax-highlighter')).toHaveTextContent('graph TD');
    expect(screen.getByRole('button', { name: 'Download SVG' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Show preview' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }));
    expect(await screen.findByTestId('aui-mermaid-zoom-percent')).toBeInTheDocument();
  });

  it('copies mermaid source to the clipboard', async () => {
    await renderReadyDiagram();

    fireEvent.click(screen.getByRole('button', { name: 'Copy source' }));
    expect(writeText).toHaveBeenCalledWith('graph TD\n  A-->B');
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeInTheDocument();
  });

  it('downloads the rendered SVG', async () => {
    await renderReadyDiagram();

    fireEvent.click(screen.getByRole('button', { name: 'Download SVG' }));
    expect(createObjectURL).toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mermaid');

    expect(lastDownloadBlob).toBeInstanceOf(Blob);
    expect(lastDownloadBlob?.type).toBe('image/svg+xml;charset=utf-8');
  });

  it('embeds the dark palette into downloaded SVGs', async () => {
    await renderReadyDiagram('graph TD\n  A-->B', true);

    // jsdom does not load the theme stylesheet, so stand in for its tokens.
    const themeRoot = document.querySelector('.aui-theme-root');
    expect(themeRoot).toBeInstanceOf(HTMLElement);
    if (themeRoot instanceof HTMLElement) {
      themeRoot.style.setProperty('--color-gray-275', '#343439');
      themeRoot.style.setProperty('--color-gray-300', '#3f3f46');
      themeRoot.style.setProperty('--color-gray-400', '#52525b');
      themeRoot.style.setProperty('--color-gray-1000', '#fdfdfd');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Download SVG' }));
    expect(lastDownloadBlob).toBeInstanceOf(Blob);
    const payload = await new Promise<string>(resolve => {
      if (lastDownloadBlob == null) {
        resolve('');
        return;
      }
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        resolve(typeof reader.result === 'string' ? reader.result : '');
      });
      reader.readAsText(lastDownloadBlob);
    });
    expect(payload).toContain('<style');
    expect(payload).toContain('!important');
  });

  it('maximizes into a dialog with a single rendered SVG, resetting to fit', async () => {
    await renderReadyDiagram();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoomPercent()).toBe('125%');
    expect(screen.getAllByTestId('aui-mermaid-svg')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Maximize' }));
    expect(screen.getByTestId('aui-mermaid-diagram')).toHaveAttribute('data-maximized', 'true');

    const dialog = screen.getByRole('dialog', { name: 'Mermaid diagram' });
    expect(within(dialog).getByTestId('aui-mermaid-toolbar-maximized')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Minimize' })).toBeInTheDocument();
    // Inline copy unmounts — only the dialog keeps a rendered SVG — and the
    // remounted viewport starts fitted again instead of keeping 125%.
    await within(dialog).findByTestId('aui-mermaid-zoom-percent');
    expect(screen.getAllByTestId('aui-mermaid-svg')).toHaveLength(1);
    expect(within(dialog).getByTestId('aui-mermaid-svg').querySelector('svg')).not.toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Minimize' }));
    expect(screen.getByTestId('aui-mermaid-diagram')).toHaveAttribute('data-maximized', 'false');
    expect(screen.queryByRole('dialog', { name: 'Mermaid diagram' })).not.toBeInTheDocument();
    await screen.findByTestId('aui-mermaid-zoom-percent');
    expect(screen.getAllByTestId('aui-mermaid-svg')).toHaveLength(1);
  });

  it('strips in-diagram colours before rendering in dark mode only', async () => {
    const code = 'flowchart TD\n  A --> B\n  classDef hot fill:#ff0000\n  style B fill:#ffff00';
    await renderReadyDiagram(code, true);
    const darkCode: string = mermaidMocks.render.mock.calls[0]?.[1] ?? '';
    expect(darkCode).not.toContain('classDef');
    expect(darkCode).not.toContain('style B');
    expect(darkCode).toContain('A --> B');
  });

  it('keeps the dark palette solely in CSS theme overrides', async () => {
    await renderReadyDiagram('graph TD\n  A-->B', true);

    // No JS theme variables: mermaid always initializes with the stock theme
    // and dark colours come from the .aui-theme-root.dark CSS overrides alone.
    const initArg: { theme?: string } | undefined = mermaidMocks.initialize.mock.calls[0]?.[0];
    expect(initArg?.theme).toBe('default');
    expect(initArg).not.toHaveProperty('themeVariables');

    const css = readFileSync('src/styles.css', 'utf8');
    const mermaidCss = css.slice(css.indexOf('Mermaid diagrams'), css.indexOf('Owned palette'));
    expect(mermaidCss).toContain('.aui-theme-root.dark .aui-mermaid-preview');
    expect(mermaidCss).toContain('fill: var(--color-gray-275) !important');
    expect(mermaidCss).toContain('stroke: var(--color-gray-300) !important');
    expect(mermaidCss).toContain('stroke: var(--color-gray-400) !important');
    expect(mermaidCss).toContain('var(--color-gray-1000) !important');
    expect(mermaidCss).toContain(':is(text, tspan)');
    expect(mermaidCss).not.toContain('gray-250');
    expect(mermaidCss).not.toContain('react-markdown-mermaid');
  });
});
