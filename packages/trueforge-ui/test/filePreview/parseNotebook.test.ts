import { describe, expect, it } from 'vitest';

import { notebookLanguage, parseNotebook, pickRichOutput, stripAnsi } from '@/filePreview/parseNotebook.js';

const NOTEBOOK = {
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { language_info: { name: 'python' } },
  cells: [
    { cell_type: 'markdown', source: ['# Title\n', 'Body'] },
    {
      cell_type: 'code',
      execution_count: 1,
      source: 'print(1)',
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['1\n'] },
        { output_type: 'error', ename: 'ValueError', evalue: 'bad', traceback: ['\u001b[31mValueError\u001b[0m: bad'] },
      ],
    },
    { cell_type: 'raw', source: 'raw text' },
  ],
};

describe('parseNotebook', () => {
  it('reads cells, joins line lists and defaults missing outputs', () => {
    const notebook = parseNotebook(JSON.stringify(NOTEBOOK));
    expect(notebook?.cells.map(cell => cell.cell_type)).toEqual(['markdown', 'code', 'raw']);
    expect(notebook?.cells[0]).toEqual({ cell_type: 'markdown', source: '# Title\nBody' });
    expect(notebook && notebookLanguage(notebook)).toBe('python');

    const bare = parseNotebook(JSON.stringify({ nbformat: 4, cells: [{ cell_type: 'code', source: 'x' }] }));
    expect(bare?.cells[0]).toMatchObject({ cell_type: 'code', outputs: [] });
  });

  it('falls back to the kernel language', () => {
    const notebook = parseNotebook(
      JSON.stringify({ nbformat: 4, cells: [], metadata: { kernelspec: { language: 'julia' } } }),
    );
    expect(notebook && notebookLanguage(notebook)).toBe('julia');
  });

  it('returns null for malformed, unsupported or non-notebook json', () => {
    expect(parseNotebook('{')).toBeNull();
    expect(parseNotebook('{"nbformat":3,"worksheets":[]}')).toBeNull();
    expect(parseNotebook('{"nbformat":4,"cells":[{"cell_type":"code","source":5}]}')).toBeNull();
    expect(parseNotebook('{"nbformat":4,"cells":[{"cell_type":"video","source":""}]}')).toBeNull();
    expect(parseNotebook('[]')).toBeNull();
  });
});

describe('stripAnsi', () => {
  it('removes color and cursor sequences', () => {
    expect(stripAnsi('\u001b[0;31mError\u001b[0m \u001b[1;32mok\u001b[0m\u001b[2K')).toBe('Error ok');
    expect(stripAnsi('plain')).toBe('plain');
  });
});

describe('pickRichOutput', () => {
  it('prefers html, then images, then text', () => {
    expect(pickRichOutput({ 'text/html': ['<b>x</b>'], 'text/plain': 'x' })).toEqual({
      kind: 'html',
      html: '<b>x</b>',
    });
    expect(pickRichOutput({ 'image/png': 'AAAA\n', 'text/plain': 'fig' })).toEqual({
      kind: 'image',
      mimeType: 'image/png',
      base64: 'AAAA',
    });
    expect(pickRichOutput({ 'image/jpeg': 'BBBB' })).toMatchObject({ kind: 'image', mimeType: 'image/jpeg' });
    expect(pickRichOutput({ 'text/plain': ['a', 'b'] })).toEqual({ kind: 'text', text: 'ab' });
    expect(pickRichOutput({ 'application/json': { a: 1 } })).toBeUndefined();
  });

  it('uses a static fallback instead of html that needs scripts', () => {
    expect(pickRichOutput({ 'text/html': '<script>draw()</script>', 'image/png': 'AAAA' })).toMatchObject({
      kind: 'image',
    });
    expect(pickRichOutput({ 'text/html': '<script>draw()</script>', 'text/plain': 'Figure' })).toEqual({
      kind: 'html',
      html: '<script>draw()</script>',
    });
  });

  it('drops an image payload that is not base64', () => {
    expect(pickRichOutput({ 'image/png': '"onerror="alert(1)' })).toBeUndefined();
  });
});
