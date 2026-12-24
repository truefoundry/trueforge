import { describe, expect, it } from 'vitest';

import { parseDelimitedText } from '@/filePreview/parseDelimitedText.js';
import { TABLE_PREVIEW_COLUMN_LIMIT, TABLE_PREVIEW_ROW_LIMIT } from '@/filePreview/parsedTable.js';

describe('parseDelimitedText', () => {
  it('keeps quoted commas, quotes and newlines inside one cell', async () => {
    const text = 'name,note\n"Doe, Jane","said ""hi""\nthen left"\nSam,ok\n';
    await expect(parseDelimitedText({ text, delimiter: ',' })).resolves.toEqual({
      headers: ['name', 'note'],
      rows: [
        ['Doe, Jane', 'said "hi"\nthen left'],
        ['Sam', 'ok'],
      ],
      rowsTruncated: false,
      columnsTruncated: false,
    });
  });

  it('splits tsv on tabs and leaves commas alone', async () => {
    const parsed = await parseDelimitedText({ text: 'a,b\tc\n1,2\t3\n', delimiter: '\t' });
    expect(parsed?.headers).toEqual(['a,b', 'c']);
    expect(parsed?.rows).toEqual([['1,2', '3']]);
  });

  it('keeps blank and duplicate headers and pads ragged rows to one width', async () => {
    const parsed = await parseDelimitedText({ text: 'id,,id\n1,2\n4,5,6,7\n', delimiter: ',' });
    expect(parsed?.headers).toEqual(['id', '', 'id', '']);
    expect(parsed?.rows).toEqual([
      ['1', '2', '', ''],
      ['4', '5', '6', '7'],
    ]);
  });

  it('drops a byte order mark and blank lines', async () => {
    const parsed = await parseDelimitedText({ text: '\uFEFFa,b\n\n1,2\n\n', delimiter: ',' });
    expect(parsed?.headers).toEqual(['a', 'b']);
    expect(parsed?.rows).toEqual([['1', '2']]);
  });

  it('caps rows and flags the cut only when more rows exist', async () => {
    const lines = (count: number) => ['n', ...Array.from({ length: count }, (_, index) => String(index))].join('\n');

    const exact = await parseDelimitedText({ text: lines(TABLE_PREVIEW_ROW_LIMIT), delimiter: ',' });
    expect(exact?.rows).toHaveLength(TABLE_PREVIEW_ROW_LIMIT);
    expect(exact?.rowsTruncated).toBe(false);

    const over = await parseDelimitedText({ text: lines(TABLE_PREVIEW_ROW_LIMIT + 5), delimiter: ',' });
    expect(over?.rows).toHaveLength(TABLE_PREVIEW_ROW_LIMIT);
    expect(over?.rows.at(-1)).toEqual([String(TABLE_PREVIEW_ROW_LIMIT - 1)]);
    expect(over?.rowsTruncated).toBe(true);
  });

  it('does not let blank lines use up the row budget', async () => {
    const rows = Array.from({ length: TABLE_PREVIEW_ROW_LIMIT + 5 }, (_, index) => String(index)).join('\n');
    const text = `n\n${'\n'.repeat(TABLE_PREVIEW_ROW_LIMIT + 100)}${rows}`;
    const parsed = await parseDelimitedText({ text, delimiter: ',' });
    expect(parsed?.rows).toHaveLength(TABLE_PREVIEW_ROW_LIMIT);
    expect(parsed?.rows[0]).toEqual(['0']);
    expect(parsed?.rowsTruncated).toBe(true);
  });

  it('caps columns', async () => {
    const wide = Array.from({ length: TABLE_PREVIEW_COLUMN_LIMIT + 3 }, (_, index) => `c${index}`).join(',');
    const parsed = await parseDelimitedText({ text: `${wide}\n${wide}\n`, delimiter: ',' });
    expect(parsed?.headers).toHaveLength(TABLE_PREVIEW_COLUMN_LIMIT);
    expect(parsed?.rows[0]).toHaveLength(TABLE_PREVIEW_COLUMN_LIMIT);
    expect(parsed?.columnsTruncated).toBe(true);
  });

  it('returns null for an unterminated quote so the caller shows raw text', async () => {
    await expect(parseDelimitedText({ text: 'a,b\n"open,1\n2,3\n', delimiter: ',' })).resolves.toBeNull();
  });

  it('keeps a stray quote inside an unquoted field', async () => {
    const parsed = await parseDelimitedText({ text: 'size,item\n5" screen,tv\n', delimiter: ',' });
    expect(parsed?.rows).toEqual([['5" screen', 'tv']]);
  });
});
