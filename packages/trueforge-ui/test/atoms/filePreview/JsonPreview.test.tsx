// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { JsonPreview } from '@/atoms/filePreview/JsonPreview.js';

import { WithFakeMonaco } from '../../utils/fakeMonaco.js';

function renderJson(props: { text: string; lines: boolean }) {
  return render(<JsonPreview {...props} />, { wrapper: WithFakeMonaco });
}

describe('JsonPreview', () => {
  it('shows indented json in a folding editor and the exact original text under Raw', () => {
    const text = '{"id":12345678901234567890,"tags":["a"]}';
    renderJson({ text, lines: false });

    expect(screen.queryByRole('button', { name: 'Table' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Formatted' })).toHaveAttribute('aria-pressed', 'true');
    const editor = screen.getByTestId('monaco');
    expect(editor).toHaveAttribute('data-language', 'json');
    expect(editor).toHaveAttribute('data-folding', 'true');
    expect(editor.textContent).toContain('"tags": [');
    // Re-serializing rounds the integer, which is why Raw exists.
    expect(editor.textContent).not.toContain('12345678901234567890');

    fireEvent.click(screen.getByRole('button', { name: 'Raw' }));
    expect(screen.getByTestId('monaco').textContent).toBe(text);
  });

  it('shows invalid json as plain text without a toggle', () => {
    renderJson({ text: '{"a":', lines: false });

    expect(screen.getByTestId('monaco').textContent).toBe('{"a":');
    expect(screen.getByTestId('monaco')).toHaveAttribute('data-language', 'plaintext');
    expect(screen.queryByRole('button', { name: 'Raw' })).not.toBeInTheDocument();
  });

  it('shows flat json lines as a table first', () => {
    renderJson({ text: '{"id":1,"name":"Ada"}\n{"id":2,"name":"Sam"}\n', lines: true });

    expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('columnheader', { name: 'name' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Sam' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Formatted' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByTestId('monaco').textContent).toContain('"name": "Ada"');
  });

  it('formats nested json lines one document per line when a table does not fit', () => {
    renderJson({ text: '{"a":{"b":1}}\n{"a":{"b":2}}\n', lines: true });

    expect(screen.queryByRole('button', { name: 'Table' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Formatted' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('monaco').textContent).toContain('"b": 2');
  });

  it('shows json lines with a bad line as plain text', () => {
    renderJson({ text: '{"a":1}\noops\n', lines: true });

    expect(screen.queryByRole('button', { name: 'Raw' })).not.toBeInTheDocument();
    expect(screen.getByTestId('monaco').textContent).toContain('oops');
  });
});
