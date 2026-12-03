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
  vi.mocked(mermaid.initialize).mockClear();
  vi.mocked(mermaid.render).mockClear();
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
        themeVariables: expect.objectContaining({ primaryColor: '#343439', lineColor: '#52525b' }),
      }),
    );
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

  it('moves the diagram into a dialog when maximized and back when minimized', async () => {
    await renderDiagram();
    fireEvent.click(screen.getByRole('button', { name: 'Maximize' }));
    expect(screen.getByRole('dialog', { name: 'Mermaid diagram' })).toBeInTheDocument();
    expect(screen.getAllByTestId('aui-mermaid-diagram')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('aui-mermaid-preview')).toBeInTheDocument();
  });
});
