/**
 * The preview cannot open tabs, so a clicked link is sent to the app instead of being followed.
 * Listens in the capture phase so the page's own handlers cannot swallow the click first.
 */
function linkScript(appOrigin: string): string {
  return `<script>(function () {
  function onClick(event) {
    if (event.button > 1) return; // right click
    var link = event.composedPath().find(function (node) {
      return node.localName === 'a' && node.hasAttribute('href');
    });
    if (!link) return;
    event.preventDefault();
    var href = link.getAttribute('href').trim();
    // Followed normally, a # link would load the app here, because the preview borrows the app's base address.
    if (href.charAt(0) === '#') location.replace(location.href.split('#')[0] + href);
    else parent.postMessage({ previewLink: href }, ${JSON.stringify(appOrigin)});
  }
  window.addEventListener('click', onClick, true);
  window.addEventListener('auxclick', onClick, true); // middle click
})();</script>`;
}

/** The doctype comes first so the page stays in standards mode with the script ahead of its own markup. */
export function withPreviewLinkHandler(html: string): string {
  return `<!doctype html>${linkScript(window.location.origin)}${html}`;
}

/** The sender is untrusted HTML: accept only this frame, and open only web and email links. Web links go through `openWebLink`, which asks first. */
export function openPreviewLink({
  event,
  frame,
  openWebLink,
}: {
  event: MessageEvent;
  frame: Window | null;
  openWebLink: (url: string) => void;
}): void {
  if (frame === null || event.source !== frame) return;
  const data: unknown = event.data;
  if (typeof data !== 'object' || data === null || !('previewLink' in data)) return;
  const href = data.previewLink;
  if (typeof href !== 'string') return;
  if (/^(https?:)?\/\//i.test(href)) openWebLink(href);
  else if (/^mailto:/i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
}
