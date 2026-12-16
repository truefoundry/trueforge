'use client';

import {
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnDefTemplate,
  type ColumnSizingState,
  type Header,
  type RowData,
  type SortingState,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';

import { cn } from '../lib/cn.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './Table.js';

declare module '@tanstack/react-table' {
  // TanStack fixes these parameter names for ColumnMeta; the fields below are plain classes.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    headerClassName?: string;
    cellClassName?: string;
    /** Use when a cell owns clicks (menus, copy controls) that must not trigger the row click. */
    cellStopPropagation?: boolean;
  }
}

export type DataTableProps<TData> = {
  columns: ColumnDef<TData>[];
  data: TData[];
  getRowId: (row: TData) => string;
  onRowClick?: (row: TData) => void;
  rowClassName?: string | ((row: TData) => string | undefined);
  /**
   * When set, replaces the default per-cell body. Caller owns the `<tr>` (and keys).
   * Headers, sorting, and column widths (via `<colgroup>`) still come from `columns`.
   */
  renderRow?: (row: TData) => ReactNode;
  className?: string;
};

function stopCellClick(event: MouseEvent<HTMLTableCellElement>) {
  event.stopPropagation();
}

// Callers rebuild column definitions on re-renders, so templates are called as
// render functions rather than mounted as new components, which would remount
// cell content (and close open menus) on every parent render.
function renderColumnTemplate<TContext extends object>({
  template,
  context,
}: {
  template: ColumnDefTemplate<TContext> | undefined;
  context: TContext;
}): ReactNode {
  if (template == null) return null;
  return typeof template === 'function' ? template(context) : template;
}

function ColumnResizeHandle<TData>({ header }: { header: Header<TData, unknown> }): ReactNode {
  if (!header.column.getCanResize()) return null;
  return (
    <div
      // Mouse/touch grip only — keep it out of the columnheader accessible name.
      aria-hidden
      onMouseDown={header.getResizeHandler()}
      onTouchStart={header.getResizeHandler()}
      onClick={event => event.stopPropagation()}
      className="absolute top-0 right-0 z-20 h-full w-1.5 cursor-col-resize touch-none select-none"
    />
  );
}

/** Shared sortable + resizable table; sorting only reorders the rows the caller already loaded. */
export function DataTable<TData>({
  columns,
  data,
  getRowId,
  onRowClick,
  rowClassName,
  renderRow,
  className,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>({});
  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnSizing },
    onSortingChange: setSorting,
    onColumnSizingChange: setColumnSizing,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getRowId: originalRow => getRowId(originalRow),
    enableColumnResizing: true,
    columnResizeMode: 'onChange',
    defaultColumn: {
      minSize: 64,
      size: 160,
      maxSize: 640,
    },
  });

  const leafColumns = table.getAllLeafColumns();
  const totalSize = table.getCenterTotalSize();

  return (
    <Table className={cn('table-fixed', className)} style={{ width: totalSize, minWidth: totalSize }}>
      <colgroup>
        {leafColumns.map(column => (
          <col key={column.id} style={{ width: column.getSize() }} />
        ))}
      </colgroup>
      <TableHeader>
        {table.getHeaderGroups().map(headerGroup => (
          <TableRow key={headerGroup.id} className="hover:bg-transparent">
            {headerGroup.headers.map(header => {
              const canSort = header.column.getCanSort();
              const sorted = header.column.getIsSorted();
              const SortIcon = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown;
              return (
                <TableHead
                  key={header.id}
                  className={cn('relative', header.column.columnDef.meta?.headerClassName)}
                  style={{ width: header.getSize() }}
                  aria-sort={
                    canSort ? (sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none') : undefined
                  }
                >
                  {header.isPlaceholder ? null : canSort ? (
                    <button
                      type="button"
                      onClick={header.column.getToggleSortingHandler()}
                      className="group/sort inline-flex cursor-pointer items-center gap-1 text-xs tracking-wide text-text-secondary uppercase"
                    >
                      {renderColumnTemplate({ template: header.column.columnDef.header, context: header.getContext() })}
                      <SortIcon
                        aria-hidden
                        className={cn(
                          'size-3 shrink-0',
                          sorted ? 'opacity-100' : 'opacity-40 group-hover/sort:opacity-100',
                        )}
                      />
                    </button>
                  ) : (
                    renderColumnTemplate({ template: header.column.columnDef.header, context: header.getContext() })
                  )}
                  <ColumnResizeHandle header={header} />
                </TableHead>
              );
            })}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map(row =>
          renderRow != null ? (
            renderRow(row.original)
          ) : (
            <TableRow
              key={row.id}
              className={cn(
                onRowClick ? 'cursor-pointer' : undefined,
                typeof rowClassName === 'function' ? rowClassName(row.original) : rowClassName,
              )}
              onClick={onRowClick ? () => onRowClick(row.original) : undefined}
            >
              {row.getVisibleCells().map(cell => (
                <TableCell
                  key={cell.id}
                  className={cn('min-w-0 overflow-hidden', cell.column.columnDef.meta?.cellClassName)}
                  style={{ width: cell.column.getSize() }}
                  onClick={cell.column.columnDef.meta?.cellStopPropagation ? stopCellClick : undefined}
                >
                  {renderColumnTemplate({ template: cell.column.columnDef.cell, context: cell.getContext() })}
                </TableCell>
              ))}
            </TableRow>
          ),
        )}
      </TableBody>
    </Table>
  );
}
