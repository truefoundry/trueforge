/** Object store prefix holding the files of every version of the artifact. */
export function artifactFilesPrefix({ tenant_id, artifact_id }: { tenant_id: string; artifact_id: string }): string {
  return `artifacts/${tenant_id}/${artifact_id}/`;
}

/** Relative `/`-separated path without backslashes or empty, `.` or `..` segments. */
export function isSafeRelativePath(path: string): boolean {
  return (
    !path.startsWith('/') && !path.includes('\\') && path.split('/').every(s => s !== '' && s !== '.' && s !== '..')
  );
}
