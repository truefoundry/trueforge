/** Longest file name most filesystems accept, in UTF-8 bytes. */
const MAX_FILE_NAME_BYTES = 255;
/** At most 4 bytes each, so a name cut to this many characters leaves at least 55 bytes for a prefix. */
const SHORTENED_NAME_CHARACTERS = 50;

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

/**
 * Closest name to `name` that `isSafeFileName` accepts. A name that is too long keeps its end, and so its extension.
 * Unusual spaces, such as in macOS screenshot names, become plain ones so the agent can type the path. A `prefix`,
 * itself a safe name, is kept in front and counts towards the length.
 */
export function toSafeFileName(name: string, { prefix = '' }: { prefix?: string } = {}): string {
  const cleaned = name.replace(/\s/gu, ' ').replace(new RegExp(UNSAFE_CHARACTER, 'gu'), '_').trim();
  const shortened = Array.from(cleaned).slice(-SHORTENED_NAME_CHARACTERS).join('').trim();
  const usable = [cleaned, shortened].filter(isSafeFileName).map(candidate => `${prefix}${candidate}`);
  return usable.find(isSafeFileName) ?? `${prefix}file`;
}
