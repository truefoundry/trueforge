// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { JsonPreview } from '@/atoms/filePreview/JsonPreview.js';

describe('JsonPreview', () => {
  it('shows indented json and the exact original text under Raw', () => {
    const text = '{"id":12345678901234567890,"tags":["a"]}';
    render(<JsonPreview text={text} lines={false} />);

    expect(screen.queryByRole('button', { name: 'Table' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Formatted' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.body.textContent).toContain('"tags": [');
    // Re-serializing rounds the integer, which is why Raw exists.
    expect(document.body.textContent).not.toContain('12345678901234567890');

    fireEvent.click(screen.getByRole('button', { name: 'Raw' }));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('shows invalid json as raw text without a toggle', () => {
    render(<JsonPreview text={'{"a":'} lines={false} />);

    expect(screen.getByText('{"a":')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Raw' })).not.toBeInTheDocument();
  });

  it('shows flat json lines as a table first', () => {
    render(<JsonPreview text={'{"id":1,"name":"Ada"}\n{"id":2,"name":"Sam"}\n'} lines />);

    expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('columnheader', { name: 'name' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Sam' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Formatted' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(document.body.textContent).toContain('"name": "Ada"');
  });

  it('formats nested json lines one document per line when a table does not fit', () => {
    render(<JsonPreview text={'{"a":{"b":1}}\n{"a":{"b":2}}\n'} lines />);

    expect(screen.queryByRole('button', { name: 'Table' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Formatted' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.body.textContent).toContain('"b": 2');
  });

  it('shows json lines with a bad line as raw text', () => {
    render(<JsonPreview text={'{"a":1}\noops\n'} lines />);

    expect(screen.queryByRole('button', { name: 'Raw' })).not.toBeInTheDocument();
    expect(document.body.textContent).toContain('oops');
  });
});
