import { z } from 'zod';

import { buildParsedTable, TABLE_PREVIEW_ROW_LIMIT, type ParsedTable } from './parsedTable.js';

const FlatRecordSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

/** Pretty-prints JSON text. Returns null when the text is not valid JSON. */
export function formatJson(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text);
    return JSON.stringify(value, null, 2);
  } catch {
    return null;
  }
}

export type ParsedJsonLines = {
  /** One indented document per line of the file. */
  formatted: string;
  /** Set when the first rows are flat objects, so a grid reads better than nested text. */
  table: ParsedTable | null;
};

function cellText(value: string | number | boolean | null): string {
  return value === null ? 'null' : String(value);
}

function flatTable(records: z.infer<typeof FlatRecordSchema>[]): ParsedTable | null {
  const columns = new Set<string>();
  for (const record of records) {
    for (const key of Object.keys(record)) columns.add(key);
  }
  const headers = [...columns];
  const rows = records.map(record =>
    headers.map(header => (Object.hasOwn(record, header) ? cellText(record[header] ?? null) : '')),
  );
  return buildParsedTable([headers, ...rows]);
}

/**
 * Parses JSON Lines (one document per line). Returns null when any line is invalid, so the caller
 * shows the raw text. Only the rows the table can show are checked for the flat-object shape.
 */
export function parseJsonLines(text: string): ParsedJsonLines | null {
  const documents: unknown[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    try {
      documents.push(JSON.parse(line));
    } catch {
      return null;
    }
  }
  if (documents.length === 0) return null;

  // One row past the cap lets the table report that more rows exist.
  const sampled = documents.slice(0, TABLE_PREVIEW_ROW_LIMIT + 1).map(document => FlatRecordSchema.safeParse(document));
  const records = sampled.flatMap(result => (result.success ? [result.data] : []));
  const table = records.length === sampled.length ? flatTable(records) : null;

  return {
    formatted: documents.map(document => JSON.stringify(document, null, 2)).join('\n'),
    table,
  };
}
