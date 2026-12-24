import type { TableDelimiter } from './readFilePreview.js';

/** DataTable is not virtualized, so the preview renders a bounded window of the file. */
export const TABLE_PREVIEW_ROW_LIMIT = 500;
export const TABLE_PREVIEW_COLUMN_LIMIT = 50;

export type ParsedTable = {
  headers: string[];
  rows: string[][];
  rowsTruncated: boolean;
  columnsTruncated: boolean;
};

/**
 * Parses the first rows of a CSV or TSV file. Returns null when the text is not a usable table
 * (empty, or a quoted field that never closes), so the caller can fall back to the raw text.
 * papaparse loads on first use so chats without CSV files never download it.
 */
export async function parseDelimitedText({
  text,
  delimiter,
}: {
  text: string;
  delimiter: TableDelimiter;
}): Promise<ParsedTable | null> {
  const { default: Papa } = await import('papaparse');
  // One row past the header and the cap tells us whether the file continues.
  const result = Papa.parse<string[]>(text, {
    delimiter,
    preview: TABLE_PREVIEW_ROW_LIMIT + 2,
    skipEmptyLines: 'greedy',
  });
  // An unterminated quote swallows the rest of the file into one cell.
  if (result.errors.some(error => error.code === 'MissingQuotes')) return null;
  const [headerRow, ...bodyRows] = result.data;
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
