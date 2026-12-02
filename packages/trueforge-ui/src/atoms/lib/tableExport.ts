import type { ExtraProps } from 'react-markdown';

export type TableRows = string[][];

type NodePosition = NonNullable<ExtraProps['node']>['position'];

/** Header and body rows as plain cell text, matching what the user sees in the rendered table. */
export function readTableRows(table: HTMLTableElement): TableRows {
  return Array.from(table.rows, row => Array.from(row.cells, cell => (cell.textContent ?? '').trim()));
}

function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function toCsv(rows: TableRows): string {
  return rows.map(row => row.map(csvField).join(',')).join('\r\n');
}

/** Tabs and newlines would break the row/column layout when pasted into a spreadsheet. */
export function toTsv(rows: TableRows): string {
  return rows.map(row => row.map(cell => cell.replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
}

function markdownCell(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replaceAll('|', '\\|');
}

export function toMarkdownTable(rows: TableRows): string {
  const [header, ...body] = rows;
  if (header == null) return '';
  const line = (cells: string[]) => `| ${cells.map(markdownCell).join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...body.map(line)].join('\n');
}

/** Original markdown for a parsed node, so inline formatting such as links survives a copy. */
export function sliceNodeSource({ content, position }: { content: string; position: NodePosition }): string | null {
  const start = position?.start.offset;
  const end = position?.end.offset;
  if (start == null || end == null || start < 0 || end > content.length || start >= end) return null;
  return content.slice(start, end);
}
