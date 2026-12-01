// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MermaidDiagram, sanitizeMermaidSource } from '@/atoms/MermaidDiagram.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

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
});

describe('MermaidDiagram', () => {
  const writeText = vi.fn(() => Promise.resolve());
  const createObjectURL = vi.fn(() => 'blob:mermaid');
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    writeText.mockClear();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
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

  it('renders preview with toolbar controls', () => {
    render(
      <SlotsProvider>
        <MermaidDiagram code={'graph TD\n  A-->B'} />
      </SlotsProvider>,
    );

    expect(screen.getByTestId('aui-mermaid-diagram')).toHaveAttribute('data-view', 'preview');
    expect(screen.getByTestId('aui-mermaid-preview')).toBeInTheDocument();
    expect(screen.getByTestId('aui-mermaid-block')).toHaveTextContent('graph TD');
    expect(screen.getByRole('button', { name: 'Show source' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy source' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download SVG' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Maximize' })).toBeInTheDocument();
    expect(screen.getByTestId('aui-mermaid-zoom-controls')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeInTheDocument();
  });

  it('zooms the preview from the bottom-right controls', () => {
    render(
      <SlotsProvider>
        <MermaidDiagram code={'graph TD\n  A-->B'} />
      </SlotsProvider>,
    );

    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    const zoomOut = screen.getByRole('button', { name: 'Zoom out' });
    expect(zoomIn).toBeEnabled();
    expect(zoomOut).toBeEnabled();

    fireEvent.click(zoomIn);
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeEnabled();

    // Zoom out to the floor — control disables at 50%.
    for (let i = 0; i < 8; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    }
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
  });

  it('switches between preview and source', () => {
    render(
      <SlotsProvider>
        <MermaidDiagram code={'graph TD\n  A-->B'} />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show source' }));
    expect(screen.getByTestId('aui-mermaid-diagram')).toHaveAttribute('data-view', 'source');
    expect(screen.getByTestId('aui-mermaid-source')).toBeInTheDocument();
    expect(screen.queryByTestId('aui-mermaid-preview')).not.toBeInTheDocument();
    expect(screen.getByTestId('aui-syntax-highlighter')).toHaveTextContent('graph TD');
    expect(screen.getByRole('button', { name: 'Download SVG' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Show preview' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }));
    expect(screen.getByTestId('aui-mermaid-preview')).toBeInTheDocument();
  });

  it('copies mermaid source to the clipboard', async () => {
    render(
      <SlotsProvider>
        <MermaidDiagram code={'graph TD\n  A-->B'} />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy source' }));
    expect(writeText).toHaveBeenCalledWith('graph TD\n  A-->B');
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeInTheDocument();
  });

  it('downloads the rendered SVG', () => {
    render(
      <SlotsProvider>
        <MermaidDiagram code={'graph TD\n  A-->B'} />
      </SlotsProvider>,
    );

    const preview = screen.getByTestId('aui-mermaid-preview');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 10 10');
    preview.appendChild(svg);

    fireEvent.click(screen.getByRole('button', { name: 'Download SVG' }));
    expect(createObjectURL).toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mermaid');

    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(blob?.type).toBe('image/svg+xml;charset=utf-8');
  });

  it('maximizes into a dialog with a single mermaid instance', () => {
    render(
      <SlotsProvider>
        <MermaidDiagram code={'graph TD\n  A-->B'} />
      </SlotsProvider>,
    );

    expect(screen.getAllByTestId('aui-mermaid-block')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Maximize' }));
    expect(screen.getByTestId('aui-mermaid-diagram')).toHaveAttribute('data-maximized', 'true');

    const dialog = screen.getByRole('dialog', { name: 'Mermaid diagram' });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByTestId('aui-mermaid-toolbar-maximized')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Minimize' })).toBeInTheDocument();
    expect(within(dialog).getByTestId('aui-mermaid-preview')).toBeInTheDocument();
    // Inline preview unmounts — only the dialog copy keeps a MermaidBlock.
    expect(screen.getAllByTestId('aui-mermaid-block')).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Minimize' }));
    expect(screen.getByTestId('aui-mermaid-diagram')).toHaveAttribute('data-maximized', 'false');
    expect(screen.queryByRole('dialog', { name: 'Mermaid diagram' })).not.toBeInTheDocument();
    expect(screen.getAllByTestId('aui-mermaid-block')).toHaveLength(1);
  });
});
