// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { FilePreviewPanel } from '@/atoms/FilePreviewPanel.js';
import { withPreviewLinkHandler } from '@/filePreview/htmlPreviewLinks.js';

beforeAll(() => {
  // jsdom has no native <dialog> support, so the confirm dialog's open state is stubbed.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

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
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(frame).toHaveAttribute('srcdoc', withPreviewLinkHandler('<h1>Dashboard</h1>'));

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('asks before opening a web link clicked in an html preview', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(
      <FilePreviewPanel
        name="report.html"
        placement="side"
        view={{ status: 'html', text: '<a href="https://example.com/docs">Docs</a>' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />,
    );
    const frame = screen.getByTitle('report.html');
    if (!(frame instanceof HTMLIFrameElement)) throw new Error('Expected the html preview frame');

    // The message arrives outside React, so act() applies the dialog state before the assertions.
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { data: { previewLink: 'https://example.com/docs' }, source: frame.contentWindow }),
      );
    });
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Open external link' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
    expect(open).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer');
  });

  it('keeps the first preview link when another message arrives during confirm', () => {
    render(
      <FilePreviewPanel
        name="report.html"
        placement="side"
        view={{ status: 'html', text: '<a href="https://example.com/docs">Docs</a>' }}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />,
    );
    const frame = screen.getByTitle('report.html');
    if (!(frame instanceof HTMLIFrameElement)) throw new Error('Expected the html preview frame');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { data: { previewLink: 'https://example.com/docs' }, source: frame.contentWindow }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { previewLink: 'https://evil.example/phish' },
          source: frame.contentWindow,
        }),
      );
    });

    expect(screen.getByTestId('aui-external-url-confirm-url')).toHaveTextContent('https://example.com/docs');
    expect(screen.queryByText('https://evil.example/phish')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox'));
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { previewLink: 'https://evil.example/phish' },
          source: frame.contentWindow,
        }),
      );
    });
    expect(screen.getByRole('checkbox')).toHaveAttribute('aria-checked', 'true');
  });

  it('dismisses the link confirm on Escape without closing the preview', () => {
    const onClose = vi.fn();
    render(
      <FilePreviewPanel
        name="report.html"
        placement="side"
        view={{ status: 'html', text: '<a href="https://example.com/docs">Docs</a>' }}
        onClose={onClose}
        onDownload={vi.fn()}
      />,
    );
    const frame = screen.getByTitle('report.html');
    if (!(frame instanceof HTMLIFrameElement)) throw new Error('Expected the html preview frame');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { data: { previewLink: 'https://example.com/docs' }, source: frame.contentWindow }),
      );
    });

    const dialog = screen.getByRole('dialog', { name: 'Open external link' });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('complementary', { name: 'Preview of report.html' })).toBeInTheDocument();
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

  it('still leaves full page on Escape when the preview is inside a dialog', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const onExitFullPage = vi.fn();
    render(
      <FilePreviewPanel
        name="dashboard.html"
        placement="full"
        view={{ status: 'text', text: 'hello' }}
        onClose={vi.fn()}
        onExitFullPage={onExitFullPage}
        fullPagePortalTarget={host}
      />,
    );

    fireEvent.keyDown(screen.getByRole('complementary', { name: 'Preview of dashboard.html' }), { key: 'Escape' });
    expect(onExitFullPage).toHaveBeenCalledOnce();
    host.remove();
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
    expect(frame.getAttribute('srcdoc')).toContain('<h1>Home</h1>');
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
