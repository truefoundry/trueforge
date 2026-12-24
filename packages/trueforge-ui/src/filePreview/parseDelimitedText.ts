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
  // PapaParse's `preview` counts blank lines against its budget even when they are skipped, so a file
  // with blank lines would lose rows without a truncation notice. Stop after the rows we need instead.
  // One row past the header and the cap tells us whether the file continues.
  const wanted = TABLE_PREVIEW_ROW_LIMIT + 2;
  const rows: string[][] = [];
  let unterminatedQuote = false;
  Papa.parse<string[]>(text, {
    delimiter,
    skipEmptyLines: 'greedy',
    step: (result, parser) => {
      // An unterminated quote swallows the rest of the file into one cell.
      if (result.errors.some(error => error.code === 'MissingQuotes')) unterminatedQuote = true;
      rows.push(result.data);
      if (rows.length >= wanted) parser.abort();
    },
  });
  if (unterminatedQuote) return null;
  return buildParsedTable(rows);
}
