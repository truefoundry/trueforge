// @vitest-environment jsdom
import type { ColumnDef } from '@tanstack/react-table';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DataTable } from '@/atoms/primitives/DataTable.js';

type Person = {
  id: string;
  name: string;
  age: number;
  note: string;
};

const data: Person[] = [
  { id: 'p1', name: 'Charlie', age: 30, note: 'third' },
  { id: 'p2', name: 'Alice', age: 9, note: 'first' },
  { id: 'p3', name: 'Bob', age: 100, note: 'second' },
];

const columns: ColumnDef<Person>[] = [
  {
    accessorKey: 'name',
    header: 'Name',
    sortingFn: 'alphanumeric',
    sortDescFirst: false,
  },
  {
    accessorKey: 'age',
    header: 'Age',
    sortingFn: 'basic',
    sortDescFirst: false,
  },
  {
    id: 'note',
    header: 'Note',
    enableSorting: false,
    cell: ({ row }) => row.original.note,
  },
];

function rowNames(): (string | null)[] {
  return screen
    .getAllByRole('row')
    .slice(1)
    .map(row => row.querySelector('td')?.textContent ?? null);
}

describe('DataTable', () => {
  it('renders rows in the given order', () => {
    render(<DataTable columns={columns} data={data} getRowId={person => person.id} />);

    expect(rowNames()).toEqual(['Charlie', 'Alice', 'Bob']);
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'none');
  });

  it('cycles asc, desc, then unsorted when a sortable header is clicked', () => {
    render(<DataTable columns={columns} data={data} getRowId={person => person.id} />);
    const nameHeader = screen.getByRole('columnheader', { name: 'Name' });
    const nameButton = within(nameHeader).getByRole('button', { name: 'Name' });

    fireEvent.click(nameButton);
    expect(rowNames()).toEqual(['Alice', 'Bob', 'Charlie']);
    expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');

    fireEvent.click(nameButton);
    expect(rowNames()).toEqual(['Charlie', 'Bob', 'Alice']);
    expect(nameHeader).toHaveAttribute('aria-sort', 'descending');

    fireEvent.click(nameButton);
    expect(rowNames()).toEqual(['Charlie', 'Alice', 'Bob']);
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
  });

  it('sorts numbers numerically, not alphabetically', () => {
    render(<DataTable columns={columns} data={data} getRowId={person => person.id} />);
    const ageHeader = screen.getByRole('columnheader', { name: 'Age' });

    fireEvent.click(within(ageHeader).getByRole('button', { name: 'Age' }));

    expect(rowNames()).toEqual(['Alice', 'Charlie', 'Bob']);
    expect(ageHeader).toHaveAttribute('aria-sort', 'ascending');
  });

  it('renders non-sortable headers without a button or aria-sort', () => {
    render(<DataTable columns={columns} data={data} getRowId={person => person.id} />);
    const noteHeader = screen.getByRole('columnheader', { name: 'Note' });

    expect(within(noteHeader).queryByRole('button')).not.toBeInTheDocument();
    expect(noteHeader).not.toHaveAttribute('aria-sort');
  });

  it('calls onRowClick with the row data', () => {
    const onRowClick = vi.fn();
    render(<DataTable columns={columns} data={data} getRowId={person => person.id} onRowClick={onRowClick} />);

    fireEvent.click(screen.getByText('Alice'));

    expect(onRowClick).toHaveBeenCalledWith(data[1]);
  });

  it('uses renderRow for the body while keeping header sorting', () => {
    render(
      <DataTable
        columns={columns}
        data={data}
        getRowId={person => person.id}
        renderRow={person => (
          <tr key={person.id}>
            <td>{`custom-${person.name}`}</td>
          </tr>
        )}
      />,
    );

    expect(screen.getByText('custom-Charlie')).toBeInTheDocument();
    expect(screen.queryByText('third')).not.toBeInTheDocument();

    fireEvent.click(within(screen.getByRole('columnheader', { name: 'Name' })).getByRole('button', { name: 'Name' }));
    expect(
      screen
        .getAllByRole('row')
        .slice(1)
        .map(row => row.textContent),
    ).toEqual(['custom-Alice', 'custom-Bob', 'custom-Charlie']);
  });
});
