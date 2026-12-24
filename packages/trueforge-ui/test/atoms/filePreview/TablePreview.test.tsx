// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TablePreview } from '@/atoms/filePreview/TablePreview.js';

function bodyRows() {
  return screen.getAllByRole('row').slice(1);
}

describe('TablePreview', () => {
  it('renders blank, duplicate and dotted headers as separate columns', () => {
    render(
      <TablePreview
        headers={['id', '', 'id', 'a.b']}
        rows={[
          ['1', 'x', 'y', 'z'],
          ['2', 'p', 'q', 'r'],
        ]}
      />,
    );

    const headers = screen.getAllByRole('columnheader').map(header => header.textContent);
    expect(headers).toEqual(['id', 'Column 2', 'id', 'a.b']);
    expect(
      within(bodyRows()[0]!)
        .getAllByRole('cell')
        .map(cell => cell.textContent),
    ).toEqual(['1', 'x', 'y', 'z']);
  });

  it('keeps header case and sorts the rows shown', () => {
    render(<TablePreview headers={['Name']} rows={[['b'], ['c'], ['a']]} />);

    const label = screen.getByText('Name');
    expect(label).toHaveClass('normal-case');

    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(bodyRows().map(row => row.textContent)).toEqual(['a', 'b', 'c']);
  });

  it('shows no notice for a complete table', () => {
    render(<TablePreview headers={['a']} rows={[['1']]} />);
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument();
  });

  it('says rows or columns were cut and points to the download', () => {
    const { rerender } = render(<TablePreview headers={['a']} rows={[['1']]} rowsTruncated />);
    expect(screen.getByText('Showing the first 500 rows. Download the file to see the rest.')).toBeInTheDocument();

    rerender(<TablePreview headers={['a']} rows={[['1']]} columnsTruncated />);
    expect(screen.getByText('Showing the first 100 columns. Download the file to see the rest.')).toBeInTheDocument();

    rerender(<TablePreview headers={['a']} rows={[['1']]} rowsTruncated columnsTruncated />);
    expect(
      screen.getByText('Showing the first 500 rows and 100 columns. Download the file to see the rest.'),
    ).toBeInTheDocument();
  });
});
