// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DelimitedTablePreview } from '@/atoms/filePreview/DelimitedTablePreview.js';

describe('DelimitedTablePreview', () => {
  it('renders a table by default and switches to the raw text', async () => {
    render(<DelimitedTablePreview text={'name,age\nAda,36\n'} delimiter="," />);

    expect(await screen.findByRole('columnheader', { name: 'name' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Ada' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Raw' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText(/name,age/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Raw' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('shows raw text without a toggle when the file is not a valid table', async () => {
    render(<DelimitedTablePreview text={'a,b\n"open,1\n'} delimiter="," />);

    expect(await screen.findByText(/"open,1/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Raw' })).not.toBeInTheDocument();
  });

  it('parses tab separated text', async () => {
    render(<DelimitedTablePreview text={'a\tb\n1,5\t2\n'} delimiter={'\t'} />);

    expect(await screen.findByRole('cell', { name: '1,5' })).toBeInTheDocument();
  });

  it('reparses when the text changes', async () => {
    const { rerender } = render(<DelimitedTablePreview text={'a\n1\n'} delimiter="," />);
    expect(await screen.findByRole('cell', { name: '1' })).toBeInTheDocument();

    rerender(<DelimitedTablePreview text={'a\n2\n'} delimiter="," />);
    expect(await screen.findByRole('cell', { name: '2' })).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: '1' })).not.toBeInTheDocument();
  });
});
