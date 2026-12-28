import { describe, expect, it } from 'vitest';

import { formatJson, parseJsonLines } from '@/filePreview/parseJson.js';
import { TABLE_PREVIEW_ROW_LIMIT } from '@/filePreview/parsedTable.js';

describe('formatJson', () => {
  it('indents valid json and rejects invalid json', () => {
    expect(formatJson('{"a":[1,2],"b":{"c":null}}')).toBe(
      '{\n  "a": [\n    1,\n    2\n  ],\n  "b": {\n    "c": null\n  }\n}',
    );
    expect(formatJson('{"a":')).toBeNull();
    expect(formatJson('')).toBeNull();
  });

  it('accepts a top level scalar', () => {
    expect(formatJson('42')).toBe('42');
  });
});

describe('parseJsonLines', () => {
  it('builds a table from flat objects with the union of their keys', () => {
    const parsed = parseJsonLines('{"id":1,"ok":true}\n\n{"id":2,"name":"Ada","note":null}\n');
    expect(parsed?.table).toEqual({
      headers: ['id', 'ok', 'name', 'note'],
      rows: [
        ['1', 'true', '', ''],
        ['2', '', 'Ada', 'null'],
      ],
      rowsTruncated: false,
      columnsTruncated: false,
    });
  });

  it('keeps keys like constructor as columns of their own', () => {
    const parsed = parseJsonLines('{"a":1}\n{"constructor":2}\n');
    expect(parsed?.table?.headers).toEqual(['a', 'constructor']);
    expect(parsed?.table?.rows).toEqual([
      ['1', ''],
      ['', '2'],
    ]);
  });

  it('formats each line when the lines are nested', () => {
    const parsed = parseJsonLines('{"a":{"b":1}}\n[1]\n');
    expect(parsed?.table).toBeNull();
    expect(parsed?.formatted).toBe('{\n  "a": {\n    "b": 1\n  }\n}\n[\n  1\n]');
  });

  it('skips the table when a sampled line is not a flat object', () => {
    expect(parseJsonLines('{"a":1}\n{"a":[1]}\n')?.table).toBeNull();
    expect(parseJsonLines('{"a":1}\n3\n')?.table).toBeNull();
  });

  it('returns null when any line is invalid json or the file has no lines', () => {
    expect(parseJsonLines('{"a":1}\nnot json\n')).toBeNull();
    expect(parseJsonLines('\n\n')).toBeNull();
  });

  it('flags a table cut at the row limit', () => {
    const lines = Array.from({ length: TABLE_PREVIEW_ROW_LIMIT + 3 }, (_, index) => JSON.stringify({ n: index }));
    const parsed = parseJsonLines(lines.join('\n'));
    expect(parsed?.table?.rows).toHaveLength(TABLE_PREVIEW_ROW_LIMIT);
    expect(parsed?.table?.rowsTruncated).toBe(true);
  });
});
