// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FilePreviewPanel } from '@/atoms/FilePreviewPanel.js';

import { WithFakeMonaco } from '../utils/fakeMonaco.js';

// Views that show source mount a code editor; keep the real Monaco bundle out of jsdom.
vi.mock('@/atoms/monacoPreload.js', () => ({ preloadMonaco: () => new Promise(() => undefined) }));

describe('FilePreviewPanel', () => {
  it('renders html in a sandboxed frame and closes from the header', () => {
    const onClose = vi.fn();
    render(
      <FilePreviewPanel
        name="dashboard.html"
        placement="side"
        view={{ status: 'html', text: '<h1>Dashboard</h1>' }}
        onClose={onClose}
        onDownload={vi.fn()}
      />,
    );

    const frame = screen.getByTitle('dashboard.html');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-forms');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-popups');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(frame).toHaveAttribute('srcdoc', '<h1>Dashboard</h1>');

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('renders a csv view as a table and keeps scrolling inside the table pane', async () => {
    render(
      <FilePreviewPanel
        name="rows.csv"
        placement="side"
        view={{ status: 'table', text: 'name,age\nAda,36\n', delimiter: ',' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />,
    );

    expect(await screen.findByRole('cell', { name: 'Ada' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'age' })).toBeInTheDocument();
  });

  it('plays audio and video with native controls from the object url', () => {
    const { rerender } = render(
      <FilePreviewPanel
        name="clip.mp3"
        placement="side"
        view={{ status: 'media', media: 'audio', objectUrl: 'blob:clip' }}
        onClose={vi.fn()}
      />,
    );
    const audio = screen.getByLabelText('clip.mp3');
    expect(audio.tagName).toBe('AUDIO');
    expect(audio).toHaveAttribute('src', 'blob:clip');
    expect(audio).toHaveAttribute('controls');

    rerender(
      <FilePreviewPanel
        name="demo.mp4"
        placement="side"
        view={{ status: 'media', media: 'video', objectUrl: 'blob:demo' }}
        onClose={vi.fn()}
      />,
    );
    const video = screen.getByLabelText('demo.mp4');
    expect(video.tagName).toBe('VIDEO');
    expect(video).toHaveAttribute('src', 'blob:demo');
  });

  it('renders mermaid files through the diagram slot', async () => {
    render(
      <FilePreviewPanel
        name="flow.mmd"
        placement="side"
        view={{ status: 'mermaid', text: 'graph TD\n  A-->B' }}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByTestId('aui-mermaid-preview')).toBeInTheDocument();
  });

  it('renders json, notebooks and documents through their own views', async () => {
    const { rerender } = render(
      <FilePreviewPanel
        name="data.json"
        placement="side"
        view={{ status: 'json', text: '{"a":1}', lines: false }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Formatted' })).toBeInTheDocument();

    rerender(
      <FilePreviewPanel
        name="a.ipynb"
        placement="side"
        view={{
          status: 'notebook',
          text: JSON.stringify({ nbformat: 4, cells: [{ cell_type: 'raw', source: 'hello' }] }),
        }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('hello')).toBeInTheDocument();
  });

  it('puts the view switch in the header, not in the content', async () => {
    render(
      <FilePreviewPanel
        name="rows.csv"
        placement="side"
        view={{ status: 'table', text: 'a,b\n1,2\n', delimiter: ',' }}
        onClose={vi.fn()}
      />,
    );

    await screen.findByRole('cell', { name: '1' });
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(header).getByRole('button', { name: 'Raw' })).toBeInTheDocument();
  });

  it('never paints the view switch inside the content', async () => {
    const { container } = render(
      <FilePreviewPanel
        name="rows.csv"
        placement="side"
        view={{ status: 'table', text: 'a,b\n1,2\n', delimiter: ',' }}
        onClose={vi.fn()}
      />,
    );

    await screen.findByRole('cell', { name: '1' });
    const controls = container.querySelector('[data-slot="aui_file-preview-controls"]');
    const switchGroup = screen.getByRole('group', { name: 'Table view' });
    expect(controls).toContainElement(switchGroup);
    expect(container.querySelectorAll('[role="group"]')).toHaveLength(1);
  });

  it('closes on Escape from inside the panel', () => {
    const onClose = vi.fn();
    render(
      <FilePreviewPanel
        name="page.html"
        placement="side"
        view={{ status: 'html', text: '<h1>Hi</h1>' }}
        onClose={onClose}
      />,
    );

    fireEvent.keyDown(screen.getByRole('button', { name: 'Raw' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('offers Preview and Raw for html in the header', () => {
    render(
      <FilePreviewPanel
        name="page.html"
        placement="side"
        view={{ status: 'html', text: '<h1>Hi</h1>' }}
        onClose={vi.fn()}
      />,
    );

    const header = screen.getByRole('banner');
    expect(within(header).getByRole('button', { name: 'Preview' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Raw' })).toBeInTheDocument();
  });

  it('shows source files in a read-only editor with folding', () => {
    render(
      <FilePreviewPanel
        name="Dockerfile"
        placement="side"
        view={{ status: 'text', text: 'FROM node:22', language: 'docker' }}
        onClose={vi.fn()}
      />,
      { wrapper: WithFakeMonaco },
    );

    const editor = screen.getByTestId('monaco');
    expect(editor).toHaveTextContent('FROM node:22');
    expect(editor).toHaveAttribute('data-language', 'dockerfile');
    expect(editor).toHaveAttribute('data-read-only', 'true');
    expect(editor).toHaveAttribute('data-folding', 'true');
  });

  it('renders svg in a script-free sandboxed frame without an object url', () => {
    render(
      <FilePreviewPanel
        name="diagram.svg"
        placement="side"
        view={{ status: 'svg', text: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />,
    );

    const frame = screen.getByTitle('diagram.svg');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(frame).toHaveAttribute('srcdoc', '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(frame).not.toHaveAttribute('src');
  });

  it('shows an image from the object url and downloads from the header', () => {
    const onDownload = vi.fn();
    render(
      <FilePreviewPanel
        name="chart.png"
        placement="overlay"
        view={{ status: 'media', media: 'image', objectUrl: 'blob:chart' }}
        onClose={vi.fn()}
        onDownload={onDownload}
      />,
    );

    expect(screen.getByRole('img', { name: 'chart.png' })).toHaveAttribute('src', 'blob:chart');
    expect(screen.getByRole('complementary', { name: 'Preview of chart.png' })).toHaveAttribute(
      'data-placement',
      'overlay',
    );
    expect(screen.queryByRole('separator', { name: 'Resize preview' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download chart.png' }));
    expect(onDownload).toHaveBeenCalledOnce();
  });

  it('hides the download control when no download handler is given', () => {
    render(
      <FilePreviewPanel
        name="chart.png"
        placement="overlay"
        view={{ status: 'media', media: 'image', objectUrl: 'blob:chart' }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();
  });

  it('shows a load error and closes on Escape', () => {
    const onClose = vi.fn();
    render(
      <FilePreviewPanel
        name="report.txt"
        placement="side"
        view={{ status: 'error', message: "Couldn't load a preview of this file." }}
        onClose={onClose}
        onDownload={vi.fn()}
      />,
    );

    expect(screen.getByText("Couldn't load a preview of this file.")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('complementary', { name: 'Preview of report.txt' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('reloads from the header', () => {
    const onReload = vi.fn();
    render(
      <FilePreviewPanel
        name="report.txt"
        placement="side"
        view={{ status: 'text', text: 'draft' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        onReload={onReload}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reload preview' }));
    expect(onReload).toHaveBeenCalledOnce();
  });

  it('renders a host-owned share control in the header', () => {
    render(
      <FilePreviewPanel
        name="report.txt"
        placement="side"
        view={{ status: 'text', text: 'draft' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        shareControl={<button type="button" aria-label="Share report.txt" />}
      />,
    );

    expect(screen.getByRole('button', { name: 'Share report.txt' })).toBeInTheDocument();
  });

  it('widens the side pane from the resize handle', () => {
    const onWidthChange = vi.fn();
    render(
      <div>
        <FilePreviewPanel
          name="report.txt"
          placement="side"
          widthPx={420}
          view={{ status: 'text', text: 'hello' }}
          onClose={vi.fn()}
          onDownload={vi.fn()}
          onWidthChange={onWidthChange}
        />
      </div>,
    );

    const aside = screen.getByRole('complementary', { name: 'Preview of report.txt' });
    const row = aside.parentElement;
    if (row == null) throw new Error('Expected the preview row');
    vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue(rect(420));
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(rect(1000));

    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize preview' }), { key: 'ArrowLeft' });
    expect(onWidthChange).toHaveBeenCalledWith(436);
  });

  it('fills the chat pane from the full-page control and returns on Escape', () => {
    const onEnterFullPage = vi.fn();
    const onExitFullPage = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <FilePreviewPanel
        name="dashboard.html"
        placement="side"
        view={{ status: 'html', text: '<h1>Dashboard</h1>' }}
        onClose={onClose}
        onDownload={vi.fn()}
        onEnterFullPage={onEnterFullPage}
        onExitFullPage={onExitFullPage}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Full page' }));
    expect(onEnterFullPage).toHaveBeenCalledOnce();

    rerender(
      <FilePreviewPanel
        name="dashboard.html"
        placement="full"
        view={{ status: 'html', text: '<h1>Dashboard</h1>' }}
        onClose={onClose}
        onDownload={vi.fn()}
        onEnterFullPage={onEnterFullPage}
        onExitFullPage={onExitFullPage}
      />,
    );

    const panel = screen.getByRole('complementary', { name: 'Preview of dashboard.html' });
    expect(panel).toHaveAttribute('data-placement', 'full');
    expect(panel.parentElement).not.toBe(document.body);
    expect(panel).toHaveClass('absolute', 'inset-0');
    expect(panel).not.toHaveClass('fixed');
    expect(screen.queryByRole('separator', { name: 'Resize preview' })).not.toBeInTheDocument();

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    panel.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(onExitFullPage).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Exit full page' }));
    expect(onExitFullPage).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onExitFullPage).toHaveBeenCalledTimes(2);
  });

  it('shows the folder files beside a hint, with no download or reload until a file is open', () => {
    render(
      <FilePreviewPanel
        name="Site"
        placement="side"
        view={{ status: 'loading' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        onReload={vi.fn()}
        folder={{ browser: <div>file tree</div>, fileOpen: false }}
      />,
    );

    expect(screen.getByText('file tree')).toBeVisible();
    expect(screen.getByText('Select a file to preview')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reload preview' })).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps the file list on the left of the open file while minimized', () => {
    render(
      <FilePreviewPanel
        name="Site/index.html"
        placement="side"
        view={{ status: 'html', text: '<h1>Home</h1>' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        onReload={vi.fn()}
        folder={{ browser: <div>file tree</div>, fileOpen: true }}
      />,
    );

    const tree = screen.getByText('file tree');
    const frame = screen.getByTitle('Site/index.html');
    expect(tree).toBeVisible();
    expect(frame).toHaveAttribute('srcdoc', '<h1>Home</h1>');
    expect(tree.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText('Select a file to preview')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download Site/index.html' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload preview' })).toBeInTheDocument();
  });

  it('hides the file list when maximized on an open file, but not before one is picked', () => {
    const { rerender } = render(
      <FilePreviewPanel
        name="Site/index.html"
        placement="full"
        view={{ status: 'html', text: '<h1>Home</h1>' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        folder={{ browser: <div>file tree</div>, fileOpen: true }}
      />,
    );
    expect(screen.getByText('file tree')).not.toBeVisible();
    expect(screen.getByTitle('Site/index.html')).toBeVisible();

    rerender(
      <FilePreviewPanel
        name="Site"
        placement="full"
        view={{ status: 'loading' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        folder={{ browser: <div>file tree</div>, fileOpen: false }}
      />,
    );
    expect(screen.getByText('file tree')).toBeVisible();
  });

  it('shows a copy button in the header for copyable files and omits it for binary/media views', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const { rerender } = render(
      <WithFakeMonaco>
        <FilePreviewPanel
          name="logo.svg"
          placement="side"
          view={{ status: 'svg', text: '<svg></svg>' }}
          onClose={vi.fn()}
        />
      </WithFakeMonaco>,
    );

    const copyBtn = screen.getByRole('button', { name: 'Copy logo.svg' });
    fireEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('<svg></svg>');

    rerender(
      <FilePreviewPanel
        name="photo.png"
        placement="side"
        view={{ status: 'media', media: 'image', objectUrl: 'blob:photo' }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /Copy/ })).not.toBeInTheDocument();
  });

  it('renders mermaid files without duplicate diagram toolbar controls and portals preview/raw into the header', async () => {
    render(
      <WithFakeMonaco>
        <FilePreviewPanel
          name="seq.mermaid"
          placement="side"
          view={{ status: 'mermaid', text: 'sequenceDiagram\n  A->>B: Hi' }}
          onClose={vi.fn()}
        />
      </WithFakeMonaco>,
    );

    expect(await screen.findByTestId('aui-mermaid-preview')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show source' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy source' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download SVG' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Maximize' })).not.toBeInTheDocument();
    expect(screen.getByTestId('aui-mermaid-zoom-controls')).toBeInTheDocument();

    const header = screen.getByRole('banner');
    expect(within(header).getByRole('button', { name: 'Copy seq.mermaid' })).toBeInTheDocument();
    fireEvent.click(within(header).getByRole('button', { name: 'Raw' }));
    expect(screen.getByTestId('monaco')).toHaveTextContent('sequenceDiagram');
  });
});

function rect(width: number): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: 0,
    width,
    height: 0,
    toJSON() {
      return {};
    },
  };
}
