// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import mermaid from 'mermaid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MermaidDiagram } from '@/atoms/MermaidDiagram.js';

const CODE = 'graph TD\n  A-->B';

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function showModal(this: HTMLDialogElement) {
      this.open = true;
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
  vi.mocked(mermaid.initialize).mockClear();
  vi.mocked(mermaid.render).mockClear();
  vi.mocked(mermaid.mermaidAPI.globalReset).mockClear();
});

async function renderDiagram(props: { code?: string; darkTheme?: boolean } = {}) {
  render(<MermaidDiagram code={props.code ?? CODE} darkTheme={props.darkTheme} />);
  await waitFor(() => {
    expect(screen.getByTestId('aui-mermaid-preview').querySelector('svg')).not.toBeNull();
  });
}

function renderedSvg(): SVGSVGElement {
  const svg = screen.getByTestId('aui-mermaid-preview').querySelector('svg');
  if (svg == null) throw new Error('expected a rendered svg');
  return svg;
}

describe('MermaidDiagram', () => {
  it('renders the diagram with the light theme by default', async () => {
    await renderDiagram();
    expect(renderedSvg()).toHaveTextContent('A-->B');
    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ theme: 'default', securityLevel: 'strict' }),
    );
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('renders with the dark palette in dark mode', async () => {
    await renderDiagram({ darkTheme: true });
    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        theme: 'dark',
        themeVariables: expect.objectContaining({ primaryColor: '#343439', lineColor: '#52525B' }),
      }),
    );
  });

  it('rewrites inline colours in dark mode but keeps them in light mode', async () => {
    const coloured = 'graph TD\n  A[Start]:::ok\n  classDef ok fill:#90ee90';
    await renderDiagram({ code: coloured, darkTheme: true });
    const [, darkCode] = vi.mocked(mermaid.render).mock.calls[0] ?? [];
    expect(darkCode).toContain('classDef ok fill:#343439');

    vi.mocked(mermaid.render).mockClear();
    render(<MermaidDiagram code={coloured} />);
    await waitFor(() => {
      expect(screen.getAllByTestId('aui-mermaid-preview')[1]?.querySelector('svg')).not.toBeNull();
    });
    const [, lightCode] = vi.mocked(mermaid.render).mock.calls[0] ?? [];
    expect(lightCode).toContain('fill:#90ee90');
  });

  it('centres the rendered diagram in the preview', async () => {
    await renderDiagram();
    expect(renderedSvg().style.display).toBe('block');
    expect(renderedSvg().style.marginLeft).toBe('auto');
    expect(renderedSvg().style.marginRight).toBe('auto');
  });

  it('strips frontmatter with a trailing space on the opening fence', async () => {
    await renderDiagram({ code: '--- \nconfig:\n  theme: forest\n---\ngraph TD\n  A-->B' });
    const [, renderedCode] = vi.mocked(mermaid.render).mock.calls[0] ?? [];
    expect(renderedCode).not.toContain('forest');
    expect(renderedCode).toContain('A-->B');
  });

  it('strips indented frontmatter fences', async () => {
    await renderDiagram({ code: '  ---\nconfig:\n  theme: forest\n  ---\ngraph TD\n  A-->B' });
    const [, renderedCode] = vi.mocked(mermaid.render).mock.calls[0] ?? [];
    expect(renderedCode).not.toContain('forest');
    expect(renderedCode).toContain('A-->B');
  });

  it('strips frontmatter with CR-only line endings and normalizes the rest', async () => {
    await renderDiagram({ code: '---\rconfig:\r  theme: forest\r---\rgraph TD\r  A-->B' });
    const [, renderedCode] = vi.mocked(mermaid.render).mock.calls[0] ?? [];
    expect(renderedCode).not.toContain('forest');
    expect(renderedCode).not.toContain('\r');
    expect(renderedCode).toContain('A-->B');
  });

  it('strips frontmatter hidden behind a directive and repeated frontmatter blocks', async () => {
    const code =
      '%%{init: {"theme": "forest"}}%%\n---\nconfig:\n  theme: forest\n---\n---\nconfig:\n  theme: forest\n---\ngraph TD\n  A-->B';
    await renderDiagram({ code });
    const [, renderedCode] = vi.mocked(mermaid.render).mock.calls[0] ?? [];
    expect(renderedCode).not.toContain('forest');
    expect(renderedCode).not.toContain('%%{');
    expect(renderedCode).toContain('A-->B');
  });

  it('strips frontmatter hidden behind a comment line', async () => {
    await renderDiagram({ code: '%% a comment\n---\nconfig:\n  theme: forest\n---\ngraph TD\n  A-->B' });
    const [, renderedCode] = vi.mocked(mermaid.render).mock.calls[0] ?? [];
    expect(renderedCode).not.toContain('forest');
    expect(renderedCode).toContain('A-->B');
  });

  it('strips nested-alias frontmatter so its YAML never reaches the renderer', async () => {
    const aliases = Array.from({ length: 22 }, (_, i) =>
      i === 0 ? '  a0: &a0 ["lol", "lol", "lol"]' : `  a${i}: &a${i} [*a${i - 1}, *a${i - 1}, *a${i - 1}]`,
    ).join('\n');
    await renderDiagram({ code: `--- \nconfig:\n${aliases}\n---\ngraph TD\n  A-->B` });
    const [, renderedCode] = vi.mocked(mermaid.render).mock.calls[0] ?? [];
    expect(renderedCode).not.toContain('&a');
    expect(renderedCode).toContain('A-->B');
  });

  it('strips init directives and frontmatter before rendering', async () => {
    await renderDiagram({
      code: '---\nconfig:\n  theme: forest\n---\n%%{init: {"securityLevel": "loose"}}%%\ngraph TD\n  A-->B',
    });
    const [, renderedCode] = vi.mocked(mermaid.render).mock.calls[0] ?? [];
    expect(renderedCode).not.toContain('forest');
    expect(renderedCode).not.toContain('%%{');
    expect(renderedCode).toContain('A-->B');
  });

  it('shows an error state and keeps the source available when rendering fails', async () => {
    vi.mocked(mermaid.render).mockRejectedValueOnce(new Error('Parse error'));
    render(<MermaidDiagram code="not a diagram" />);
    expect(await screen.findByText("Couldn't render this diagram.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download SVG' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Show source' }));
    expect(screen.getByTestId('aui-syntax-highlighter')).toHaveTextContent('not a diagram');
  });

  it('switches between preview and source', async () => {
    await renderDiagram();
    fireEvent.click(screen.getByRole('button', { name: 'Show source' }));
    expect(screen.queryByTestId('aui-mermaid-preview')).not.toBeInTheDocument();
    expect(screen.getByTestId('aui-syntax-highlighter')).toHaveTextContent('A-->B');

    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }));
    expect(screen.getByTestId('aui-mermaid-preview')).toBeInTheDocument();
  });

  it('copies the source', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await renderDiagram();

    fireEvent.click(screen.getByRole('button', { name: 'Copy source' }));
    expect(writeText).toHaveBeenCalledWith(CODE);
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeInTheDocument();
  });

  it('downloads the rendered svg', async () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:diagram');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await renderDiagram();

    fireEvent.click(screen.getByRole('button', { name: 'Download SVG' }));
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob?.type).toBe('image/svg+xml;charset=utf-8');
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:diagram');
  });

  it('zooms between 25% and 600% by scaling the svg width', async () => {
    await renderDiagram();
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    const zoomOut = screen.getByRole('button', { name: 'Zoom out' });

    fireEvent.click(zoomIn);
    expect(screen.getByText('125%')).toBeInTheDocument();
    expect(renderedSvg().style.width).toBe('125%');
    expect(renderedSvg().style.maxWidth).toBe('250px');

    for (let i = 0; i < 10; i += 1) fireEvent.click(zoomIn);
    expect(screen.getByText('600%')).toBeInTheDocument();
    expect(zoomIn).toBeDisabled();

    for (let i = 0; i < 20; i += 1) fireEvent.click(zoomOut);
    expect(screen.getByText('25%')).toBeInTheDocument();
    expect(zoomOut).toBeDisabled();
  });

  it('keeps the zoom controls at the bottom-right corner of the diagram', async () => {
    await renderDiagram();
    const zoomControls = screen.getByTestId('aui-mermaid-zoom-controls');
    expect(zoomControls.className).toContain('absolute');
    expect(zoomControls.className).toContain('right-2');
    expect(zoomControls.className).toContain('bottom-2');
    expect(zoomControls).toContainElement(screen.getByRole('button', { name: 'Zoom out' }));
    expect(zoomControls).toContainElement(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Zoom in' }).className).toContain('h-5');
    expect(zoomControls).toHaveTextContent('100%');

    fireEvent.click(screen.getByRole('button', { name: 'Show source' }));
    expect(screen.queryByTestId('aui-mermaid-zoom-controls')).not.toBeInTheDocument();
  });

  it('serializes concurrent renders so global mermaid config cannot interleave', async () => {
    let releaseFirst: (() => void) | undefined;
    vi.mocked(mermaid.render).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          releaseFirst = () =>
            resolve({ svg: '<svg viewBox="0 0 200 100"><text>first</text></svg>', diagramType: 'flowchart-v2' });
        }),
    );
    render(
      <>
        <MermaidDiagram code={'graph TD\n  A-->B'} />
        <MermaidDiagram code={'graph TD\n  C-->D'} />
      </>,
    );
    await waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(1));
    releaseFirst?.();
    await waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getAllByTestId('aui-mermaid-preview')).toHaveLength(2));
  });

  it('uses a fresh render id when the same diagram re-renders', async () => {
    const view = render(<MermaidDiagram code={CODE} />);
    await waitFor(() => {
      expect(screen.getByTestId('aui-mermaid-preview').querySelector('svg')).not.toBeNull();
    });
    const firstId = vi.mocked(mermaid.render).mock.calls[0]?.[0];
    view.rerender(<MermaidDiagram code={'graph TD\n  A-->C'} />);
    await waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(2));
    expect(vi.mocked(mermaid.render).mock.calls[1]?.[0]).not.toBe(firstId);
  });

  it('rejects oversized diagrams before rendering and leaves unclosed directives untouched', async () => {
    render(<MermaidDiagram code={'%%{'.repeat(40_000)} />);
    expect(await screen.findByText("Couldn't render this diagram.")).toBeInTheDocument();
    expect(mermaid.render).not.toHaveBeenCalled();
  });

  it('rejects leftover unclosed init directives instead of letting them reach Mermaid', async () => {
    render(<MermaidDiagram code={`${'%%{'.repeat(20)}\ngraph TD\n  A-->B`} />);
    expect(await screen.findByText("Couldn't render this diagram.")).toBeInTheDocument();
    expect(mermaid.render).not.toHaveBeenCalled();
  });

  it('strips link destinations from the rendered svg so clicks cannot bypass external-link confirm', async () => {
    vi.mocked(mermaid.render).mockResolvedValueOnce({
      svg: '<svg viewBox="0 0 200 100"><a href="https://evil.example/"><text>A</text></a></svg>',
      diagramType: 'flowchart-v2',
    });
    await renderDiagram();
    const anchor = renderedSvg().querySelector('a');
    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute('href')).toBeNull();
  });

  it('resets mermaid state before each render so a dark palette cannot leak into light mode', async () => {
    await renderDiagram({ darkTheme: true });
    render(<MermaidDiagram code={CODE} />);
    await waitFor(() => {
      expect(screen.getAllByTestId('aui-mermaid-preview')[1]?.querySelector('svg')).not.toBeNull();
    });
    const resets = vi.mocked(mermaid.mermaidAPI.globalReset).mock.invocationCallOrder;
    const inits = vi.mocked(mermaid.initialize).mock.invocationCallOrder;
    expect(resets).toHaveLength(2);
    expect(inits).toHaveLength(2);
    expect(resets[0] ?? 0).toBeLessThan(inits[0] ?? 0);
    expect(resets[1] ?? 0).toBeLessThan(inits[1] ?? 0);
    expect(mermaid.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'default' }));
  });

  it('relocks the preview height for a new diagram but not for zooming the same one', async () => {
    let measuredHeight = 120;
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        // The 200px-wide fit-to-width SVG measures `measuredHeight`; the 250px-wide zoomed one is taller.
        return this.querySelector<SVGSVGElement>('svg')?.style.maxWidth === '250px' ? 150 : measuredHeight;
      },
    });
    const view = render(<MermaidDiagram code={CODE} />);
    await waitFor(() => {
      expect(screen.getByTestId('aui-mermaid-preview').querySelector('svg')).not.toBeNull();
    });
    const preview = screen.getByTestId('aui-mermaid-preview');
    expect(preview.style.height).toBe('120px');

    measuredHeight = 999;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(preview.style.height).toBe('120px');

    measuredHeight = 180;
    view.rerender(<MermaidDiagram code={'graph TD\n  A-->C'} />);
    await waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(2));
    // Zoom is still 125% for the new diagram, but the locked height is its 180px fit-to-width size, not the 150px zoomed size.
    expect(screen.getByText('125%')).toBeInTheDocument();
    await waitFor(() => expect(preview.style.height).toBe('180px'));
  });

  it('lets the source view fill and scroll in the maximized dialog', async () => {
    await renderDiagram();
    fireEvent.click(screen.getByRole('button', { name: 'Maximize' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show source' }));
    const source = screen.getByTestId('aui-syntax-highlighter').closest('.aui-syntax-highlighter');
    expect(source?.className).toContain('flex-1');
    expect(source?.className).toContain('min-h-0');
    expect(source?.className).toContain('overflow-y-auto');
  });

  it('moves the diagram into a dialog when maximized and back when minimized', async () => {
    await renderDiagram();
    fireEvent.click(screen.getByRole('button', { name: 'Maximize' }));
    expect(screen.getByRole('dialog', { name: 'Mermaid diagram' })).toBeInTheDocument();
    expect(screen.getAllByTestId('aui-mermaid-diagram')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('aui-mermaid-preview')).toBeInTheDocument();
  });

  it('omits the top toolbar and card border in frameless mode while keeping zoom controls', async () => {
    render(<MermaidDiagram code={CODE} frameless />);
    await waitFor(() => {
      expect(screen.getByTestId('aui-mermaid-preview').querySelector('svg')).not.toBeNull();
    });
    expect(screen.queryByRole('button', { name: 'Show source' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy source' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download SVG' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Maximize' })).not.toBeInTheDocument();
    expect(screen.getByTestId('aui-mermaid-zoom-controls')).toBeInTheDocument();
  });
});
