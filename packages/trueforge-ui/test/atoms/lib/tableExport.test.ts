// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { readTableRows, sliceNodeSource, toCsv, toMarkdownTable, toTsv } from '@/atoms/lib/tableExport.js';

function buildTable(html: string): HTMLTableElement {
  const host = document.createElement('div');
  host.innerHTML = `<table>${html}</table>`;
  const table = host.querySelector('table');
  if (table == null) throw new Error('table not created');
  return table;
}

describe('readTableRows', () => {
  it('reads header and body cells as trimmed text', () => {
    const table = buildTable(
      '<thead><tr><th> Name </th><th>Hits</th></tr></thead><tbody><tr><td><b>aviso</b></td><td>127</td></tr></tbody>',
    );
    expect(readTableRows(table)).toEqual([
      ['Name', 'Hits'],
      ['aviso', '127'],
    ]);
  });

  it('returns no rows for an empty table', () => {
    expect(readTableRows(buildTable(''))).toEqual([]);
  });
});

describe('toCsv', () => {
  it('quotes fields with commas, quotes, and newlines', () => {
    expect(toCsv([['a,b', 'say "hi"', 'line1\nline2', 'plain']])).toBe('"a,b","say ""hi""","line1\nline2",plain');
  });

  it('joins rows with CRLF', () => {
    expect(
      toCsv([
        ['a', 'b'],
        ['1', '2'],
      ]),
    ).toBe('a,b\r\n1,2');
  });

  it('returns an empty string for no rows', () => {
    expect(toCsv([])).toBe('');
  });

  it('prefixes formula-leading cells so spreadsheets treat them as text', () => {
    expect(toCsv([['=HYPERLINK("x")', '+1+1', '-cmd', '@SUM(A1)', '-5', '3.5', 'a=b']])).toBe(
      '"\'=HYPERLINK(""x"")",\'+1+1,\'-cmd,\'@SUM(A1),-5,3.5,a=b',
    );
  });
});

describe('toTsv', () => {
  it('replaces tabs and newlines inside cells with spaces', () => {
    expect(
      toTsv([
        ['a\tb', 'x\ny'],
        ['1', '2'],
      ]),
    ).toBe('a b\tx y\n1\t2');
  });

  it('returns an empty string for no rows', () => {
    expect(toTsv([])).toBe('');
  });

  it('prefixes formula-leading cells but keeps plain numbers', () => {
    expect(toTsv([['=1+1', '@x', '-5', 'ok']])).toBe("'=1+1\t'@x\t-5\tok");
  });
});

describe('toMarkdownTable', () => {
  it('builds a pipe table with a separator row and escapes pipes', () => {
    expect(
      toMarkdownTable([
        ['Route', 'Hits'],
        ['a|b', '4'],
      ]),
    ).toBe('| Route | Hits |\n| --- | --- |\n| a\\|b | 4 |');
  });

  it('emits header and separator for a header-only table', () => {
    expect(toMarkdownTable([['A', 'B']])).toBe('| A | B |\n| --- | --- |');
  });

  it('flattens newlines in cells', () => {
    expect(toMarkdownTable([['A'], ['x\ny']])).toBe('| A |\n| --- |\n| x y |');
  });

  it('returns an empty string for no rows', () => {
    expect(toMarkdownTable([])).toBe('');
  });
});

describe('sliceNodeSource', () => {
  const content = 'intro\n\n| A |\n| - |\n| 1 |\n\noutro';
  const at = (offset?: number) => ({ line: 1, column: 1, offset });

  it('returns the source between the node offsets', () => {
    expect(sliceNodeSource({ content, position: { start: at(7), end: at(24) } })).toBe('| A |\n| - |\n| 1 |');
  });

  it('returns null for a node nested past column 1 (blockquote or list)', () => {
    const nested = '> | A |\n> | - |\n> | 1 |';
    const pos = { line: 1, column: 3, offset: 2 };
    expect(sliceNodeSource({ content: nested, position: { start: pos, end: at(nested.length) } })).toBeNull();
  });

  it('returns null when offsets are missing', () => {
    expect(sliceNodeSource({ content, position: undefined })).toBeNull();
    expect(sliceNodeSource({ content, position: { start: at(), end: at() } })).toBeNull();
  });

  it('returns null when offsets fall outside the content', () => {
    expect(sliceNodeSource({ content: 'abc', position: { start: at(0), end: at(99) } })).toBeNull();
  });
});
