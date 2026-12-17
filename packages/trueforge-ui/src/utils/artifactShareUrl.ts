/** Query key for a maximized shared artifact preview when the host does not use `withRouter`. */
export const SHARED_ARTIFACT_QUERY = 'sharedArtifact';

export function readSharedArtifactSearch(search: string): string | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const ref = params.get(SHARED_ARTIFACT_QUERY);
  return ref != null && ref.length > 0 ? ref : null;
}

/** Drops the share key from the address bar so closing the preview and reloading does not reopen it. */
export function clearSharedArtifactSearch(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete(SHARED_ARTIFACT_QUERY);
  window.history.replaceState(window.history.state, '', url);
}
