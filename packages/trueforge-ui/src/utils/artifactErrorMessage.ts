const NO_ACCESS_MESSAGE = "You don't have access to open this artifact.";
const NOT_FOUND_MESSAGE = 'This artifact or file was not found. It may have been removed.';

function statusCodeOf(error: unknown): number | undefined {
  if (error == null || typeof error !== 'object' || !('statusCode' in error)) return undefined;
  return typeof error.statusCode === 'number' ? error.statusCode : undefined;
}

/**
 * Artifact reads fail with 403 when a shared-session viewer is not the creator and 404 when a file was
 * removed, so those get their own copy; anything else keeps the caller's generic message.
 */
export function artifactErrorMessage({ error, fallback }: { error: unknown; fallback: string }): string {
  const status = statusCodeOf(error);
  if (status === 403) return NO_ACCESS_MESSAGE;
  if (status === 404) return NOT_FOUND_MESSAGE;
  return fallback;
}
