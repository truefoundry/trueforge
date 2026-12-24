// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { InlineFilePreviewCard } from '@/atoms/InlineFilePreviewCard.js';

describe('InlineFilePreviewCard', () => {
  it('shows a scaled html thumbnail and enlarges from the card', () => {
    const onEnlarge = vi.fn();
    render(
      <InlineFilePreviewCard
        name="Metrics redesign"
        enlarged={false}
        view={{ status: 'html', text: '<h1>Metrics</h1>' }}
        onEnlarge={onEnlarge}
        onDownload={vi.fn()}
      />,
    );

    const thumbnail = screen.getByTitle('Thumbnail of Metrics redesign');
    expect(thumbnail).toHaveAttribute('sandbox', 'allow-scripts');
    expect(thumbnail.getAttribute('sandbox')).not.toContain('allow-popups');
    expect(thumbnail.getAttribute('sandbox')).not.toContain('allow-forms');
    expect(thumbnail).toHaveAttribute('srcdoc', '<h1>Metrics</h1>');
    expect(screen.getByText('Metrics redesign')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enlarge Metrics redesign' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enlarge preview of Metrics redesign' }));
    expect(onEnlarge).toHaveBeenCalledOnce();
  });

  it('shows an svg thumbnail in a script-free sandboxed frame', () => {
    render(
      <InlineFilePreviewCard
        name="diagram.svg"
        enlarged={false}
        view={{ status: 'svg', text: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }}
        onEnlarge={vi.fn()}
        onDownload={vi.fn()}
      />,
    );

    const thumbnail = screen.getByTitle('Thumbnail of diagram.svg');
    expect(thumbnail.tagName).toBe('IFRAME');
    expect(thumbnail).toHaveAttribute('sandbox', '');
    expect(thumbnail.getAttribute('sandbox')).not.toContain('allow-scripts');
    expect(thumbnail.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(thumbnail).toHaveAttribute('srcdoc', '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(thumbnail).not.toHaveAttribute('src');
  });

  it('saves from the header and still enlarges from the thumbnail', async () => {
    const onEnlarge = vi.fn();
    const onSave = vi.fn();
    render(
      <InlineFilePreviewCard
        name="Metrics redesign"
        enlarged={false}
        view={{ status: 'html', text: '<h1>Metrics</h1>' }}
        onEnlarge={onEnlarge}
        onSave={onSave}
        onDownload={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Enlarge Metrics redesign' })).not.toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save Metrics redesign' });
    expect(save).toHaveTextContent('Save');
    fireEvent.mouseEnter(save);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Save as artifact');
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
    expect(onEnlarge).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Enlarge preview of Metrics redesign' }));
    expect(onEnlarge).toHaveBeenCalledOnce();
  });

  it('disables save and explains that the response must finish', async () => {
    const onSave = vi.fn();
    render(
      <InlineFilePreviewCard
        name="Metrics redesign"
        enlarged={false}
        view={{ status: 'html', text: '<h1>Metrics</h1>' }}
        onEnlarge={vi.fn()}
        onSave={onSave}
        saveDisabled
        onDownload={vi.fn()}
      />,
    );

    const save = screen.getByRole('button', { name: 'Save Metrics redesign' });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.mouseEnter(save.parentElement ?? save);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Available after the response is complete');
  });

  it('inerts markdown thumbnail controls so they stay out of the tab order', () => {
    const { container } = render(
      <InlineFilePreviewCard
        name="notes.md"
        enlarged={false}
        view={{ status: 'markdown', text: 'See [docs](https://example.com/docs).' }}
        onEnlarge={vi.fn()}
        onDownload={vi.fn()}
      />,
    );

    const thumbnailRoot = container.querySelector('[aria-hidden="true"]');
    expect(thumbnailRoot).toBeInstanceOf(HTMLElement);
    if (!(thumbnailRoot instanceof HTMLElement)) {
      throw new Error('expected thumbnail wrapper');
    }
    // This happens on React 18 hosts, and in jsdom, where boolean inert never becomes a live DOM flag.
    expect(thumbnailRoot.inert).toBe(true);
    expect(thumbnailRoot.querySelector('a[href="https://example.com/docs"]')).not.toBeNull();
  });

  it('shows a markdown-rendered source thumbnail for text files', () => {
    render(
      <InlineFilePreviewCard
        name="styles.css"
        enlarged={false}
        view={{ status: 'text', text: 'body { color: red; }', language: 'css' }}
        onEnlarge={vi.fn()}
        onDownload={vi.fn()}
      />,
    );

    const thumbnail = screen.getByTitle('Thumbnail of styles.css');
    expect(thumbnail).toHaveClass('overflow-hidden', 'bg-card-bg');
    expect(thumbnail).toHaveTextContent('body { color: red; }');
    expect(screen.getByText('styles.css')).toBeInTheDocument();
  });

  it('shows the first rows of a csv as a source thumbnail', () => {
    render(
      <InlineFilePreviewCard
        name="rows.csv"
        enlarged={false}
        view={{ status: 'table', text: 'name,age\nAda,36', delimiter: ',' }}
        onEnlarge={vi.fn()}
        onDownload={vi.fn()}
      />,
    );

    expect(screen.getByTitle('Thumbnail of rows.csv')).toHaveTextContent('name,age');
  });

  it('shows the start of json, notebook and mermaid files as source thumbnails', () => {
    const cases = [
      { name: 'data.json', view: { status: 'json', text: '{"alpha":1}', lines: false } },
      { name: 'run.ipynb', view: { status: 'notebook', text: '{"nbformat":4,"cells":[]}' } },
      { name: 'flow.mmd', view: { status: 'mermaid', text: 'graph TD' } },
    ] as const;
    for (const { name, view } of cases) {
      const { unmount } = render(
        <InlineFilePreviewCard name={name} enlarged={false} view={view} onEnlarge={vi.fn()} onDownload={vi.fn()} />,
      );
      expect(screen.getByTitle(`Thumbnail of ${name}`)).toHaveTextContent(view.text.slice(0, 8));
      unmount();
    }
  });

  it('shows an icon and type label for documents, audio and video', () => {
    const cases = [
      { name: 'q3.xlsx', view: { status: 'document', format: 'xlsx', blob: new Blob(['x']) }, label: 'XLSX' },
      { name: 'brief.docx', view: { status: 'document', format: 'docx', blob: new Blob(['x']) }, label: 'DOCX' },
      { name: 'clip.mp3', view: { status: 'media', media: 'audio', objectUrl: 'blob:a' }, label: 'Audio' },
      { name: 'demo.mp4', view: { status: 'media', media: 'video', objectUrl: 'blob:v' }, label: 'Video' },
    ] as const;
    for (const { name, view, label } of cases) {
      const { unmount } = render(
        <InlineFilePreviewCard name={name} enlarged={false} view={view} onEnlarge={vi.fn()} onDownload={vi.fn()} />,
      );
      expect(screen.getByText(label)).toBeInTheDocument();
      unmount();
    }
  });

  it('shows an Artifact badge instead of save when the card is already saved', () => {
    const onSave = vi.fn();
    render(
      <InlineFilePreviewCard
        name="Metrics redesign"
        enlarged={false}
        view={{ status: 'html', text: '<h1>Metrics</h1>' }}
        onEnlarge={vi.fn()}
        onSave={onSave}
        showArtifactBadge
        onDownload={vi.fn()}
      />,
    );

    const badge = screen.getByText('Artifact').closest('[data-slot="badge"]');
    expect(badge).not.toBeNull();
    expect(badge?.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Save Metrics redesign' })).not.toBeInTheDocument();
  });
});
