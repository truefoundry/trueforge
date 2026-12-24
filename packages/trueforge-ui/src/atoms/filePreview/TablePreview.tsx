'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { TABLE_PREVIEW_COLUMN_LIMIT, TABLE_PREVIEW_ROW_LIMIT } from '../../filePreview/parsedTable.js';
import { DataTable } from '../primitives/DataTable.js';

export type TablePreviewProps = {
  headers: string[];
  rows: string[][];
  rowsTruncated?: boolean;
  columnsTruncated?: boolean;
};

type PreviewRow = { index: number; cells: string[] };

function getPreviewRowId(row: PreviewRow): string {
  return String(row.index);
}

function truncationNotice({
  rowsTruncated,
  columnsTruncated,
}: {
  rowsTruncated: boolean;
  columnsTruncated: boolean;
}): string | null {
  if (rowsTruncated && columnsTruncated) {
    return `Showing the first ${TABLE_PREVIEW_ROW_LIMIT} rows and ${TABLE_PREVIEW_COLUMN_LIMIT} columns. Download the file to see the rest.`;
  }
  if (rowsTruncated) return `Showing the first ${TABLE_PREVIEW_ROW_LIMIT} rows. Download the file to see the rest.`;
  if (columnsTruncated) {
    return `Showing the first ${TABLE_PREVIEW_COLUMN_LIMIT} columns. Download the file to see the rest.`;
  }
  return null;
}

/** Sortable grid for parsed tabular data (CSV, TSV). Column ids are positions because file headers can be blank, repeated or contain dots. */
export function TablePreview({ headers, rows, rowsTruncated = false, columnsTruncated = false }: TablePreviewProps) {
  const columns = useMemo<ColumnDef<PreviewRow>[]>(
    () =>
      headers.map((header, columnIndex) => {
        const label = header.length > 0 ? header : `Column ${columnIndex + 1}`;
        return {
          id: `column-${columnIndex}`,
          accessorFn: row => row.cells[columnIndex] ?? '',
          // DataTable upper-cases sortable headers; file headers keep their own case.
          header: () => (
            <span className="truncate normal-case" title={label}>
              {label}
            </span>
          ),
          cell: ({ getValue }) => {
            const value = String(getValue());
            return (
              <span className="block truncate" title={value}>
                {value}
              </span>
            );
          },
          meta: { headerClassName: 'overflow-hidden [&>button]:max-w-full' },
        };
      }),
    [headers],
  );
  const data = useMemo(() => rows.map((cells, index) => ({ index, cells })), [rows]);
  const notice = truncationNotice({ rowsTruncated, columnsTruncated });

  return (
    <div data-slot="aui_table-preview">
      {notice != null ? (
        <p className="m-0 border-b border-border bg-secondary-bg px-4 py-2 text-xs text-text-secondary">{notice}</p>
      ) : null}
      <DataTable columns={columns} data={data} getRowId={getPreviewRowId} />
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    TablePreview: typeof TablePreview;
  }
}
