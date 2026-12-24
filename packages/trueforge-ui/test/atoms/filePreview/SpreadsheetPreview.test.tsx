// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SpreadsheetPreview } from '@/atoms/filePreview/SpreadsheetPreview.js';
import { parseSpreadsheet } from '@/filePreview/parseSpreadsheet.js';

vi.mock('@/filePreview/parseSpreadsheet.js', () => ({ parseSpreadsheet: vi.fn() }));

const TABLE = { rowsTruncated: false, columnsTruncated: false };

beforeEach(() => {
  vi.mocked(parseSpreadsheet).mockReset();
});

function chooseSheet(name: string) {
  fireEvent.click(screen.getByRole('button', { name: /^Sheet:/ }));
  fireEvent.click(screen.getByRole('option', { name }));
}

describe('SpreadsheetPreview', () => {
  it('shows the first sheet and switches tabs', async () => {
    vi.mocked(parseSpreadsheet).mockResolvedValue([
      { name: 'People', table: { headers: ['name'], rows: [['Ada']], ...TABLE } },
      { name: 'Totals', table: { headers: ['sum'], rows: [['9']], ...TABLE } },
      { name: 'Blank', table: null },
    ]);
    render(<SpreadsheetPreview blob={new Blob(['x'])} />);

    expect(await screen.findByRole('cell', { name: 'Ada' })).toBeInTheDocument();
    chooseSheet('Totals');
    expect(screen.getByRole('cell', { name: '9' })).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: 'Ada' })).not.toBeInTheDocument();

    chooseSheet('Blank');
    expect(screen.getByText('This sheet is empty.')).toBeInTheDocument();
  });

  it('starts each sheet unsorted instead of carrying over the last sheet sort', async () => {
    vi.mocked(parseSpreadsheet).mockResolvedValue([
      { name: 'First', table: { headers: ['name'], rows: [['b'], ['a']], ...TABLE } },
      { name: 'Second', table: { headers: ['city'], rows: [['y'], ['x']], ...TABLE } },
    ]);
    render(<SpreadsheetPreview blob={new Blob(['x'])} />);

    fireEvent.click(await screen.findByRole('button', { name: /name/ }));
    expect(screen.getByRole('columnheader', { name: 'name' })).toHaveAttribute('aria-sort', 'ascending');

    chooseSheet('Second');
    expect(screen.getByRole('columnheader', { name: 'city' })).toHaveAttribute('aria-sort', 'none');
    expect(
      screen
        .getAllByRole('row')
        .slice(1)
        .map(row => row.textContent),
    ).toEqual(['y', 'x']);
  });

  it('shows no preview for a corrupt workbook', async () => {
    vi.mocked(parseSpreadsheet).mockRejectedValue(new Error('Not an xlsx file'));
    render(<SpreadsheetPreview blob={new Blob(['x'])} />);

    expect(await screen.findByText('No preview available')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows no sheet picker when the workbook has one sheet', async () => {
    vi.mocked(parseSpreadsheet).mockResolvedValue([
      { name: 'Only', table: { headers: ['name'], rows: [['Ada']], ...TABLE } },
    ]);
    render(<SpreadsheetPreview blob={new Blob(['x'])} />);

    expect(await screen.findByRole('cell', { name: 'Ada' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Sheet:/ })).not.toBeInTheDocument();
  });

  it('names the picker after the open sheet', async () => {
    vi.mocked(parseSpreadsheet).mockResolvedValue([
      { name: 'People', table: { headers: ['name'], rows: [['Ada']], ...TABLE } },
      { name: 'Totals', table: { headers: ['sum'], rows: [['9']], ...TABLE } },
    ]);
    render(<SpreadsheetPreview blob={new Blob(['x'])} />);

    expect(await screen.findByRole('button', { name: 'Sheet: People' })).toBeInTheDocument();
    chooseSheet('Totals');
    expect(screen.getByRole('button', { name: 'Sheet: Totals' })).toBeInTheDocument();
  });
});
