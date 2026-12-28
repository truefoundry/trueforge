import { buildParsedTable, TABLE_PREVIEW_ROW_LIMIT, type ParsedTable } from './parsedTable.js';

export type ParsedSheet = {
  name: string;
  /** Null for a sheet with no cells. */
  table: ParsedTable | null;
};

function cellText(value: string | number | boolean | Date | null): string {
  if (value === null) return '';
  if (value instanceof Date) {
    const iso = value.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.replace('.000Z', 'Z');
  }
  return String(value);
}

/**
 * Reads every sheet of an .xlsx file and keeps the rows the table can show. Rejects when the file is
 * not a valid workbook. read-excel-file loads on first use so chats without spreadsheets never download it.
 */
export async function parseSpreadsheet(blob: Blob): Promise<ParsedSheet[]> {
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  // The parser runs on the calling thread so the host's script policy does not need to allow workers.
  const sheets = await readXlsxFile(blob, { worker: false });
  return sheets.map(sheet => ({
    name: sheet.sheet,
    // One row past the cap lets the table report that more rows exist.
    table: buildParsedTable(sheet.data.slice(0, TABLE_PREVIEW_ROW_LIMIT + 2).map(row => row.map(cellText))),
  }));
}
