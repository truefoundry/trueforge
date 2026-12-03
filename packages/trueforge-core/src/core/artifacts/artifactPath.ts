/** Relative `/`-separated path without backslashes or empty, `.` or `..` segments. */
export function isSafeRelativePath(path: string): boolean {
  return (
    !path.startsWith('/') && !path.includes('\\') && path.split('/').every(s => s !== '' && s !== '.' && s !== '..')
  );
}
