import { buildParsedTable, TABLE_PREVIEW_ROW_LIMIT, type ParsedTable } from './parsedTable.js';
import type { TableDelimiter } from './readFilePreview.js';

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
  return buildParsedTable(result.data);
}
