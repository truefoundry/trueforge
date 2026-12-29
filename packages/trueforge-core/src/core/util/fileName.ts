/** Longest file name most filesystems accept, in UTF-8 bytes. */
const MAX_FILE_NAME_BYTES = 255;

/** Control characters, bidi embeddings/overrides/isolates, path separators, and characters Windows forbids in file names. */
// eslint-disable-next-line no-control-regex -- rejecting control characters is the intent
const UNSAFE_CHARACTER = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069/\\:*?"<>|]/u;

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
