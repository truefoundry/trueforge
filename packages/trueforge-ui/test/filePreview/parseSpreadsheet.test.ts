// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseSpreadsheet } from '@/filePreview/parseSpreadsheet.js';

describe('parseSpreadsheet', () => {
  it('reads every sheet with its header row and text values', async () => {
    const sheets = await parseSpreadsheet(
      new Blob([readFileSync(new URL('../fixtures/sample.xlsx', import.meta.url))]),
    );
    expect(sheets.map(sheet => sheet.name)).toEqual(['People', 'Notes']);
    expect(sheets[0]?.table).toEqual({
      headers: ['name', 'age'],
      rows: [
        ['Ada', '36'],
        ['Grace', '45'],
      ],
      rowsTruncated: false,
      columnsTruncated: false,
    });
    expect(sheets[1]?.table?.headers).toEqual(['Remember to rename me']);
  });

  it('rejects a file that is not a workbook', async () => {
    await expect(parseSpreadsheet(new Blob(['not a zip']))).rejects.toThrow();
  });
});
