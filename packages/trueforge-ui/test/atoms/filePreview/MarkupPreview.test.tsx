// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MarkupPreview } from '@/atoms/filePreview/MarkupPreview.js';
import type { MonacoEditorCoreProps } from '@/atoms/MonacoEditorCore.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';

function FakeMonaco({ value, language, options, height }: MonacoEditorCoreProps) {
  return (
    <div
      data-testid="monaco"
      data-language={language}
      data-height={height}
      data-read-only={String(options?.readOnly)}
      data-folding={String(options?.folding)}
      data-line-numbers={String(options?.lineNumbers)}
    >
      {value}
    </div>
  );
}

function renderMarkup(props: { kind: 'html' | 'svg' | 'markdown'; text: string }) {
  return render(
    <SlotsProvider overrides={{ MonacoEditorCore: FakeMonaco }}>
      <MarkupPreview name={`sample.${props.kind}`} {...props} />
    </SlotsProvider>,
  );
}

describe('MarkupPreview', () => {
  it('shows the rendered page first and the source in a read-only folding editor under Raw', () => {
    renderMarkup({ kind: 'html', text: '<h1>Hi</h1>' });

    expect(screen.getByTitle('sample.html')).toHaveAttribute('sandbox', 'allow-scripts allow-forms');
    expect(screen.getByRole('button', { name: 'Preview' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Raw' }));
    const editor = screen.getByTestId('monaco');
    expect(editor).toHaveTextContent('<h1>Hi</h1>');
    expect(editor).toHaveAttribute('data-language', 'html');
    expect(editor).toHaveAttribute('data-read-only', 'true');
    expect(editor).toHaveAttribute('data-folding', 'true');
    expect(editor).toHaveAttribute('data-line-numbers', 'on');
    expect(editor).toHaveAttribute('data-height', '100%');
    expect(screen.queryByTitle('sample.html')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByTitle('sample.html')).toBeInTheDocument();
  });

  it('keeps svg in a script-free frame and uses the xml grammar for its source', () => {
    renderMarkup({ kind: 'svg', text: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });

    expect(screen.getByTitle('sample.svg')).toHaveAttribute('sandbox', '');
    fireEvent.click(screen.getByRole('button', { name: 'Raw' }));
    expect(screen.getByTestId('monaco')).toHaveAttribute('data-language', 'xml');
  });

  it('renders markdown and shows its source with the markdown grammar', () => {
    renderMarkup({ kind: 'markdown', text: '# Notes' });

    expect(screen.getByRole('heading', { name: 'Notes' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Raw' }));
    expect(screen.getByTestId('monaco')).toHaveAttribute('data-language', 'markdown');
    expect(screen.queryByRole('heading', { name: 'Notes' })).not.toBeInTheDocument();
  });
});
