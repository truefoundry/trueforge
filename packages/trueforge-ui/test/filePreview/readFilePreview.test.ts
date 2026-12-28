import { describe, expect, it } from 'vitest';

import {
  FILE_PREVIEW_BYTE_LIMIT,
  FILE_PREVIEW_MEDIA_BYTE_LIMIT,
  fileExtension,
  inlinePreviewKind,
  languageForFileName,
  readFilePreview,
} from '@/filePreview/readFilePreview.js';

describe('fileExtension', () => {
  it('reads the last extension and ignores a leading dot', () => {
    expect(fileExtension('report.TXT')).toBe('txt');
    expect(fileExtension('/tmp/chart.min.js')).toBe('js');
    expect(fileExtension('.gitignore')).toBe('');
    expect(fileExtension('README')).toBe('');
  });
});

function source(name: string, path = name) {
  return { name, path };
}

describe('readFilePreview', () => {
  it('classifies source, markup, and media from the file name', async () => {
    await expect(readFilePreview(new Blob(['export const n = 1;\n']), source('demo.js'))).resolves.toEqual({
      status: 'text',
      text: 'export const n = 1;\n',
      language: 'javascript',
    });
    await expect(readFilePreview(new Blob(['<h1>Hi</h1>']), source('page.html'))).resolves.toEqual({
      status: 'html',
      text: '<h1>Hi</h1>',
    });
    await expect(readFilePreview(new Blob(['# Notes\n']), source('notes.md'))).resolves.toEqual({
      status: 'markdown',
      text: '# Notes\n',
    });
    await expect(readFilePreview(new Blob(['plain']), source('notes.txt'))).resolves.toEqual({
      status: 'text',
      text: 'plain',
    });
    await expect(readFilePreview(new Blob([new Uint8Array([1, 2, 3])]), source('shot.png'))).resolves.toEqual({
      status: 'media',
      media: 'image',
      mimeType: 'image/png',
    });
    await expect(
      readFilePreview(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>']), source('diagram.svg')),
    ).resolves.toEqual({ status: 'svg', text: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });
    await expect(readFilePreview(new Blob([new Uint8Array([1, 2, 3])]), source('brief.pdf'))).resolves.toEqual({
      status: 'media',
      media: 'pdf',
      mimeType: 'application/pdf',
    });
  });

  it('classifies csv and tsv files as tables by extension, not content', async () => {
    await expect(readFilePreview(new Blob(['a,b\n1,2\n']), source('data.CSV'))).resolves.toEqual({
      status: 'table',
      text: 'a,b\n1,2\n',
      delimiter: ',',
    });
    await expect(readFilePreview(new Blob(['a\tb\n1\t2\n']), source('Results', '/tmp/results.tsv'))).resolves.toEqual({
      status: 'table',
      text: 'a\tb\n1\t2\n',
      delimiter: '\t',
    });
    await expect(readFilePreview(new Blob(['a,b\n']), source('data.txt'))).resolves.toEqual({
      status: 'text',
      text: 'a,b\n',
    });
  });

  it('classifies json, json lines, notebooks and mermaid files by extension', async () => {
    await expect(readFilePreview(new Blob(['{"a":1}']), source('data.json'))).resolves.toEqual({
      status: 'json',
      text: '{"a":1}',
      lines: false,
    });
    await expect(readFilePreview(new Blob(['{"a":1}\n{"a":2}\n']), source('events.JSONL'))).resolves.toEqual({
      status: 'json',
      text: '{"a":1}\n{"a":2}\n',
      lines: true,
    });
    await expect(readFilePreview(new Blob(['{"a":1}\n']), source('events.ndjson'))).resolves.toMatchObject({
      status: 'json',
      lines: true,
    });
    await expect(readFilePreview(new Blob(['{"cells":[]}']), source('analysis.ipynb'))).resolves.toEqual({
      status: 'notebook',
      text: '{"cells":[]}',
    });
    await expect(readFilePreview(new Blob(['graph TD\n A-->B']), source('flow.mmd'))).resolves.toEqual({
      status: 'mermaid',
      text: 'graph TD\n A-->B',
    });
    await expect(readFilePreview(new Blob(['graph TD\n A-->B']), source('flow.mermaid'))).resolves.toMatchObject({
      status: 'mermaid',
    });
  });

  it('keeps office documents as blobs without reading them as text', async () => {
    const xlsx = new Blob([new Uint8Array([80, 75, 3, 4])]);
    await expect(readFilePreview(xlsx, source('Q3', '/tmp/q3.xlsx'))).resolves.toEqual({
      status: 'document',
      format: 'xlsx',
      blob: xlsx,
    });
    const docx = new Blob([new Uint8Array([80, 75, 3, 4, 0])]);
    await expect(readFilePreview(docx, source('brief.docx'))).resolves.toEqual({
      status: 'document',
      format: 'docx',
      blob: docx,
    });
    await expect(
      readFilePreview(new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0])]), source('old.xls')),
    ).resolves.toEqual({
      status: 'unavailable',
      message: 'No preview available',
    });
  });

  it('plays audio and video from an object url with a larger size limit than text', async () => {
    const bytes = new Blob([new Uint8Array(3 * 1024 * 1024)]);
    await expect(readFilePreview(bytes, source('clip.mp3'))).resolves.toEqual({
      status: 'media',
      media: 'audio',
      mimeType: 'audio/mpeg',
    });
    await expect(readFilePreview(bytes, source('clip.m4a'))).resolves.toMatchObject({ mimeType: 'audio/mp4' });
    await expect(readFilePreview(bytes, source('clip.wav'))).resolves.toMatchObject({ mimeType: 'audio/wav' });
    await expect(readFilePreview(bytes, source('clip.ogg'))).resolves.toMatchObject({ mimeType: 'audio/ogg' });
    await expect(readFilePreview(bytes, source('demo.mp4'))).resolves.toEqual({
      status: 'media',
      media: 'video',
      mimeType: 'video/mp4',
    });
    await expect(readFilePreview(bytes, source('demo.webm'))).resolves.toMatchObject({ mimeType: 'video/webm' });

    const tooBig = new Blob([new Uint8Array(FILE_PREVIEW_MEDIA_BYTE_LIMIT + 1)]);
    await expect(readFilePreview(tooBig, source('long.mp4'))).resolves.toEqual({
      status: 'unavailable',
      message: 'This file is too large to preview. Download it to open it locally.',
    });
  });

  it('keeps the text size limit for office documents', async () => {
    const tooBig = new Blob([new Uint8Array(FILE_PREVIEW_BYTE_LIMIT + 1)]);
    await expect(readFilePreview(tooBig, source('big.xlsx'))).resolves.toMatchObject({ status: 'unavailable' });
  });

  it('maps extra source languages, including extensionless build files', async () => {
    const cases: [string, string][] = [
      ['change.diff', 'diff'],
      ['change.patch', 'diff'],
      ['app.ini', 'ini'],
      ['api.proto', 'protobuf'],
      ['main.tf', 'hcl'],
      ['vars.hcl', 'hcl'],
      ['model.r', 'r'],
      ['init.lua', 'lua'],
      ['App.vue', 'markup'],
      ['App.svelte', 'markup'],
      ['post.mdx', 'markdown'],
    ];
    for (const [name, language] of cases) {
      await expect(readFilePreview(new Blob(['x']), source(name))).resolves.toEqual({
        status: 'text',
        text: 'x',
        language,
      });
    }
    await expect(
      readFilePreview(new Blob(['FROM node']), source('Dockerfile', '/tmp/Dockerfile')),
    ).resolves.toMatchObject({
      language: 'docker',
    });
    await expect(readFilePreview(new Blob(['all:']), source('Makefile'))).resolves.toMatchObject({
      language: 'makefile',
    });
    await expect(readFilePreview(new Blob(['x']), source('Readme', '/tmp/constructor'))).resolves.toEqual({
      status: 'text',
      text: 'x',
    });
  });

  it('uses the sandbox path when the chip label has no extension', async () => {
    const html = '<!DOCTYPE html><html><body><h1>Sample</h1></body></html>';
    await expect(readFilePreview(new Blob([html]), source('Sample HTML', '/tmp/sample.html'))).resolves.toEqual({
      status: 'html',
      text: html,
    });
    const markdown = '# Sample Markdown\n\n**Bold** text\n';
    await expect(readFilePreview(new Blob([markdown]), source('Sample Markdown', '/tmp/notes.md'))).resolves.toEqual({
      status: 'markdown',
      text: markdown,
    });
  });

  it('renders an extensionless html document instead of raw source', async () => {
    const html = '<!DOCTYPE html><html><body>Hi</body></html>';
    await expect(readFilePreview(new Blob([html]), source('Sample HTML', '/tmp/Sample HTML'))).resolves.toEqual({
      status: 'html',
      text: html,
    });
  });

  it('renders an extensionless markdown note that starts with a heading', async () => {
    const markdown = '# Sample Markdown Preview\n\n**Bold** text\n';
    await expect(
      readFilePreview(new Blob([markdown]), source('Sample Markdown', '/tmp/Sample Markdown')),
    ).resolves.toEqual({
      status: 'markdown',
      text: markdown,
    });
  });

  it('refuses empty, oversized, and binary files', async () => {
    await expect(readFilePreview(new Blob([]), source('empty.txt'))).resolves.toEqual({
      status: 'unavailable',
      message: 'This file is empty.',
    });
    await expect(
      readFilePreview(new Blob([new Uint8Array(FILE_PREVIEW_BYTE_LIMIT + 1)]), source('big.txt')),
    ).resolves.toEqual({
      status: 'unavailable',
      message: 'This file is too large to preview. Download it to open it locally.',
    });
    await expect(readFilePreview(new Blob([new Uint8Array([0, 1, 2])]), source('data.txt'))).resolves.toEqual({
      status: 'unavailable',
      message: 'No preview available',
    });
  });

  it('maps a known source extension to a highlighter language', () => {
    expect(languageForFileName('main.py')).toBe('python');
    expect(languageForFileName('notes.txt')).toBeUndefined();
  });

  it('maps media and document extensions for type labels', () => {
    expect(inlinePreviewKind(source('Metrics', '/tmp/metrics.html'))).toBe('html');
    expect(inlinePreviewKind(source('chart.png'))).toBe('image');
    expect(inlinePreviewKind(source('brief.pdf'))).toBe('pdf');
    expect(inlinePreviewKind(source('diagram.svg'))).toBe('svg');
    expect(inlinePreviewKind(source('data.json'))).toBe('json');
    expect(inlinePreviewKind(source('events.jsonl'))).toBe('json');
    expect(inlinePreviewKind(source('a.ipynb'))).toBe('notebook');
    expect(inlinePreviewKind(source('a.mmd'))).toBe('mermaid');
    expect(inlinePreviewKind(source('a.xlsx'))).toBe('spreadsheet');
    expect(inlinePreviewKind(source('a.docx'))).toBe('document');
    expect(inlinePreviewKind(source('a.mp3'))).toBe('audio');
    expect(inlinePreviewKind(source('a.webm'))).toBe('video');
    expect(inlinePreviewKind(source('rows.csv'))).toBe('table');
    expect(inlinePreviewKind(source('rows.tsv'))).toBe('table');
    expect(inlinePreviewKind(source('main.py'))).toBeNull();
    expect(inlinePreviewKind(source('Sample HTML', '/tmp/Sample HTML'))).toBeNull();
  });
});
