/** Longest file name most filesystems accept, in UTF-8 bytes. */
const MAX_FILE_NAME_BYTES = 255;
/** When shortening, a longer "extension" is treated as part of the name. */
const MAX_KEPT_EXTENSION_BYTES = 32;
const FALLBACK_FILE_NAME = 'file';

/** Control characters, bidi embeddings/overrides/isolates, path separators, and characters Windows forbids in file names. */
// eslint-disable-next-line no-control-regex -- rejecting control characters is the intent
const UNSAFE_CHARACTER = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069/\\:*?"<>|]/u;
const UNSAFE_CHARACTERS = new RegExp(UNSAFE_CHARACTER.source, 'gu');

/**
 * True when the name can be written as one file as-is: not empty, `.` or `..`, no unsafe characters or surrounding
 * whitespace, and at most 255 UTF-8 bytes.
 */
export function isSafeFileName(name: string): boolean {
  return (
    name !== '' &&
    name !== '.' &&
    name !== '..' &&
    name === name.trim() &&
    !UNSAFE_CHARACTER.test(name) &&
    Buffer.byteLength(name) <= MAX_FILE_NAME_BYTES
  );
}

function truncateToBytes(value: string, maxBytes: number): string {
  let kept = '';
  let used = 0;
  for (const char of value) {
    const size = Buffer.byteLength(char);
    if (used + size > maxBytes) {
      break;
    }
    kept += char;
    used += size;
  }
  return kept;
}

function shortened(name: string): string {
  if (Buffer.byteLength(name) <= MAX_FILE_NAME_BYTES) {
    return name;
  }
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot) : '';
  const kept = Buffer.byteLength(extension) <= MAX_KEPT_EXTENSION_BYTES ? extension : '';
  const stem = name.slice(0, name.length - kept.length);
  return `${truncateToBytes(stem, MAX_FILE_NAME_BYTES - Buffer.byteLength(kept)).trimEnd()}${kept}`;
}

/**
 * Turns any name, such as one an uploader chose, into one `isSafeFileName` accepts: keeps the last path segment,
 * replaces unsafe characters with `_`, and shortens it, keeping the extension.
 */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? '';
  const cleaned = base.replace(UNSAFE_CHARACTERS, '_').replace(/\s+/gu, ' ').trim();
  return shortened(cleaned === '' || cleaned === '.' || cleaned === '..' ? FALLBACK_FILE_NAME : cleaned);
}
