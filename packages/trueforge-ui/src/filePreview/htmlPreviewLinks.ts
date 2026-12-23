/**
 * The preview cannot open tabs, so a clicked link is sent to the app instead of being followed.
 * Listens in the capture phase so the page's own handlers cannot swallow the click first.
 */
function linkScript(appOrigin: string): string {
  return `<script>(function () {
  function findLink(event) {
    return event.composedPath().find(function (node) {
      return node.localName === 'a' && node.hasAttribute('href');
    });
  }
  function finishHash(event) {
    var pending = event.previewHash;
    if (pending == null) return;
    event.previewHash = null;
    pending.restore();
    // Jump only when the page left the click uncanceled, including onclick return false.
    if (!pending.canceled()) location.replace(location.href.split('#')[0] + pending.href);
  }
  function onClickCapture(event) {
    if (event.button > 1) return; // right click
    var link = findLink(event);
    if (!link) return;
    var href = link.getAttribute('href').trim();
    // Followed normally, a # link would load the app here, because the preview borrows the app's base address.
    if (href.charAt(0) === '#') {
      var pageCanceled = false;
      var prevent = event.preventDefault.bind(event);
      event.preventDefault = function () {
        pageCanceled = true;
        prevent();
      };
      var returnValueDesc = Object.getOwnPropertyDescriptor(Event.prototype, 'returnValue');
      if (returnValueDesc != null && returnValueDesc.set != null) {
        Object.defineProperty(event, 'returnValue', {
          configurable: true,
          get: function () {
            return returnValueDesc.get.call(event);
          },
          set: function (value) {
            if (value === false) pageCanceled = true;
            returnValueDesc.set.call(event, value);
          },
        });
      }
      var previousOnClick = link.onclick;
      link.onclick = function (clickEvent) {
        var result = previousOnClick == null ? undefined : previousOnClick.call(this, clickEvent);
        if (result === false) pageCanceled = true;
        return result;
      };
      prevent();
      // Keep this click's state on the event so a nested # click cannot overwrite it.
      event.previewHash = {
        href: href,
        canceled: function () {
          return pageCanceled;
        },
        restore: function () {
          link.onclick = previousOnClick;
        },
      };
      setTimeout(function () {
        finishHash(event);
      }, 0);
      return;
    }
    event.preventDefault();
    parent.postMessage({ previewLink: href }, ${JSON.stringify(appOrigin)});
  }
  window.addEventListener('click', onClickCapture, true);
  window.addEventListener('auxclick', onClickCapture, true); // middle click
  window.addEventListener('click', finishHash);
  window.addEventListener('auxclick', finishHash);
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
