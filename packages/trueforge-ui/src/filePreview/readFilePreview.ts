/** Cap preview reads so a huge sandbox file cannot freeze the chat. */
export const FILE_PREVIEW_BYTE_LIMIT = 2 * 1024 * 1024;

/** Audio and video play from an object URL, so they get a larger cap than text. The whole file is downloaded before this check. */
export const FILE_PREVIEW_MEDIA_BYTE_LIMIT = 25 * 1024 * 1024;

/** Prism is skipped above this so a long source file still paints as plain text. */
export const FILE_PREVIEW_HIGHLIGHT_CHAR_LIMIT = 100_000;

// SVG is not listed here: image/svg+xml object URLs on the app origin can run script if
// opened as a document. Preview uses a sandboxed srcdoc frame instead (see status: 'svg').
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  ico: 'image/x-icon',
};

type PlayableMedia = { media: 'audio' | 'video'; mimeType: string };

const PLAYABLE_MEDIA_BY_EXT: Record<string, PlayableMedia> = {
  mp3: { media: 'audio', mimeType: 'audio/mpeg' },
  wav: { media: 'audio', mimeType: 'audio/wav' },
  ogg: { media: 'audio', mimeType: 'audio/ogg' },
  m4a: { media: 'audio', mimeType: 'audio/mp4' },
  mp4: { media: 'video', mimeType: 'video/mp4' },
  webm: { media: 'video', mimeType: 'video/webm' },
};

const SVG_EXT = new Set(['svg']);

const LANGUAGE_BY_EXT: Record<string, string> = {
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'tsx',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  json: 'json',
  css: 'css',
  scss: 'scss',
  xml: 'markup',
  yml: 'yaml',
  yaml: 'yaml',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  sql: 'sql',
  graphql: 'graphql',
  toml: 'toml',
  diff: 'diff',
  patch: 'diff',
  ini: 'ini',
  proto: 'protobuf',
  tf: 'hcl',
  hcl: 'hcl',
  r: 'r',
  lua: 'lua',
  // Prism has no Vue, Svelte or MDX grammar; their markup and prose highlight acceptably as these.
  vue: 'markup',
  svelte: 'markup',
  mdx: 'markdown',
  dockerfile: 'docker',
};

const LANGUAGE_BY_BASENAME: Record<string, string> = {
  dockerfile: 'docker',
  makefile: 'makefile',
  gnumakefile: 'makefile',
};

export type TableDelimiter = ',' | '\t';

function tableDelimiter(extension: string): TableDelimiter | undefined {
  if (extension === 'csv') return ',';
  if (extension === 'tsv') return '\t';
  return undefined;
}

const JSON_LINES_EXT = new Set(['jsonl', 'ndjson']);
const MERMAID_EXT = new Set(['mmd', 'mermaid']);
const HTML_EXT = new Set(['html', 'htm']);
const MARKDOWN_EXT = new Set(['md', 'markdown']);

function playableMedia(extension: string): PlayableMedia | undefined {
  return Object.hasOwn(PLAYABLE_MEDIA_BY_EXT, extension) ? PLAYABLE_MEDIA_BY_EXT[extension] : undefined;
}

export type PreviewDocumentFormat = 'xlsx' | 'docx';

function documentFormat(extension: string): PreviewDocumentFormat | undefined {
  if (extension === 'xlsx') return 'xlsx';
  if (extension === 'docx') return 'docx';
  return undefined;
}

export type ReadFilePreviewResult =
  | { status: 'text'; text: string; language?: string }
  | { status: 'markdown'; text: string }
  | { status: 'html'; text: string }
  | { status: 'svg'; text: string }
  | { status: 'table'; text: string; delimiter: TableDelimiter }
  | { status: 'json'; text: string; lines: boolean }
  | { status: 'notebook'; text: string }
  | { status: 'mermaid'; text: string }
  | { status: 'document'; format: PreviewDocumentFormat; blob: Blob }
  | { status: 'media'; media: 'image' | 'pdf' | 'audio' | 'video'; mimeType: string }
  | { status: 'unavailable'; message: string };

const EMPTY_FILE_MESSAGE = 'This file is empty.';
const TOO_LARGE_MESSAGE = 'This file is too large to preview. Download it to open it locally.';
const BINARY_MESSAGE = 'No preview available';

export function fileExtension(name: string): string {
  const base = name.split('/').pop() ?? name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

function looksBinary(text: string): boolean {
  const sample = text.length > 8000 ? text.slice(0, 8000) : text;
  return sample.includes('\0');
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read file'));
    };
    reader.readAsText(blob);
  });
}

export function languageForFileName(name: string): string | undefined {
  return LANGUAGE_BY_EXT[fileExtension(name)];
}

/** Extensionless build files such as `Dockerfile` and `Makefile` are matched by their basename. */
function languageForSource({ name, path }: { name: string; path: string }): string | undefined {
  const byExtension = LANGUAGE_BY_EXT[previewExtension({ name, path })];
  if (byExtension != null) return byExtension;
  for (const candidate of [path, name]) {
    const basename = (candidate.split('/').pop() ?? candidate).toLowerCase();
    if (Object.hasOwn(LANGUAGE_BY_BASENAME, basename)) return LANGUAGE_BY_BASENAME[basename];
  }
  return undefined;
}

/**
 * Artifact chips use a human label (`Sample HTML`) and a real sandbox path
 * (`/tmp/sample.html`). The path owns the type; the label is only a fallback.
 */
export function previewExtension({ name, path }: { name: string; path: string }): string {
  return fileExtension(path) || fileExtension(name);
}

/** Upper-case extension badge (`ZIP`) for files with no inline preview; undefined when the path has none. */
export function fileTypeLabel(source: { name: string; path: string }): string | undefined {
  const extension = previewExtension(source);
  return extension.length > 0 ? extension.toUpperCase() : undefined;
}

export type InlinePreviewKind =
  | 'html'
  | 'svg'
  | 'image'
  | 'pdf'
  | 'table'
  | 'json'
  | 'notebook'
  | 'mermaid'
  | 'spreadsheet'
  | 'document'
  | 'audio'
  | 'video';

/** Media / document kind used for type labels; chat cards are shown for every file when preview is available. */
export function inlinePreviewKind(source: { name: string; path: string }): InlinePreviewKind | null {
  const extension = previewExtension(source);
  if (tableDelimiter(extension) != null) return 'table';
  if (HTML_EXT.has(extension)) return 'html';
  if (SVG_EXT.has(extension)) return 'svg';
  if (extension === 'pdf') return 'pdf';
  if (extension === 'json' || JSON_LINES_EXT.has(extension)) return 'json';
  if (extension === 'ipynb') return 'notebook';
  if (MERMAID_EXT.has(extension)) return 'mermaid';
  if (extension === 'xlsx') return 'spreadsheet';
  if (extension === 'docx') return 'document';
  const playable = playableMedia(extension);
  if (playable != null) return playable.media;
  if (IMAGE_MIME_BY_EXT[extension] != null) return 'image';
  return null;
}

function looksLikeHtmlDocument(text: string): boolean {
  const start = text.trimStart().slice(0, 300).toLowerCase();
  return start.startsWith('<!doctype html') || start.startsWith('<html');
}

function looksLikeMarkdown(text: string): boolean {
  return /^#{1,6}\s/m.test(text.trimStart().slice(0, 500));
}

export function blobWithMimeType(blob: Blob, mimeType: string): Blob {
  if (blob.type === mimeType) return blob;
  return new Blob([blob], { type: mimeType });
}

/**
 * Classifies a sandbox file for in-chat preview. Images, PDFs, audio, video and Office
 * documents stay binary; everything else is treated as text unless the bytes look binary.
 * Classification only: parsing happens when the preview is opened.
 */
export async function readFilePreview(
  blob: Blob,
  source: { name: string; path: string },
): Promise<ReadFilePreviewResult> {
  if (blob.size === 0) {
    return { status: 'unavailable', message: EMPTY_FILE_MESSAGE };
  }

  const extension = previewExtension(source);
  const playable = playableMedia(extension);
  if (playable != null) {
    if (blob.size > FILE_PREVIEW_MEDIA_BYTE_LIMIT) {
      return { status: 'unavailable', message: TOO_LARGE_MESSAGE };
    }
    return { status: 'media', ...playable };
  }

  if (blob.size > FILE_PREVIEW_BYTE_LIMIT) {
    return { status: 'unavailable', message: TOO_LARGE_MESSAGE };
  }

  const imageMime = IMAGE_MIME_BY_EXT[extension];
  if (imageMime != null) {
    return { status: 'media', media: 'image', mimeType: imageMime };
  }
  if (extension === 'pdf') {
    return { status: 'media', media: 'pdf', mimeType: 'application/pdf' };
  }
  const format = documentFormat(extension);
  if (format != null) {
    return { status: 'document', format, blob };
  }

  const text = await readBlobText(blob);
  if (looksBinary(text)) {
    return { status: 'unavailable', message: BINARY_MESSAGE };
  }
  if (text.trim().length === 0) {
    return { status: 'unavailable', message: EMPTY_FILE_MESSAGE };
  }
  if (SVG_EXT.has(extension)) {
    return { status: 'svg', text };
  }
  if (HTML_EXT.has(extension) || (extension.length === 0 && looksLikeHtmlDocument(text))) {
    return { status: 'html', text };
  }
  if (MARKDOWN_EXT.has(extension) || (extension.length === 0 && looksLikeMarkdown(text))) {
    return { status: 'markdown', text };
  }
  if (extension === 'json') return { status: 'json', text, lines: false };
  if (JSON_LINES_EXT.has(extension)) return { status: 'json', text, lines: true };
  if (extension === 'ipynb') return { status: 'notebook', text };
  if (MERMAID_EXT.has(extension)) return { status: 'mermaid', text };

  const delimiter = tableDelimiter(extension);
  if (delimiter != null) return { status: 'table', text, delimiter };

  const language = languageForSource(source);
  if (language == null) return { status: 'text', text };
  return { status: 'text', text, language };
}
