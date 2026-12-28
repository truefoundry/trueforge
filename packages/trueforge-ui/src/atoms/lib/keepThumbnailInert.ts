/** React 18 drops boolean `inert`, so the thumbnail sets the DOM property and stays unfocusable. */
export function keepThumbnailInert(node: HTMLElement | null) {
  if (node != null) node.inert = true;
}
