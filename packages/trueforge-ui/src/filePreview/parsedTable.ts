/** DataTable is not virtualized, so the preview renders a bounded window of the file. */
export const TABLE_PREVIEW_ROW_LIMIT = 500;
export const TABLE_PREVIEW_COLUMN_LIMIT = 100;

export type ParsedTable = {
  headers: string[];
  rows: string[][];
  rowsTruncated: boolean;
  columnsTruncated: boolean;
};

/**
 * Treats the first row as the header and bounds the rest to the preview limits.
 * Rows are padded to one width. Returns null when there is no header row.
 */
export function buildParsedTable(allRows: readonly (readonly string[])[]): ParsedTable | null {
  const [headerRow, ...bodyRows] = allRows;
  if (headerRow == null) return null;

  const rowsTruncated = bodyRows.length > TABLE_PREVIEW_ROW_LIMIT;
  const rows = bodyRows.slice(0, TABLE_PREVIEW_ROW_LIMIT);
  const width = Math.max(headerRow.length, ...rows.map(row => row.length));
  const columnsTruncated = width > TABLE_PREVIEW_COLUMN_LIMIT;
  const columnCount = Math.min(width, TABLE_PREVIEW_COLUMN_LIMIT);

  return {
    headers: Array.from({ length: columnCount }, (_, index) => headerRow[index] ?? ''),
    rows: rows.map(row => Array.from({ length: columnCount }, (_, index) => row[index] ?? '')),
    rowsTruncated,
    columnsTruncated,
  };
}
