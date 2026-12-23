/**
 * A srcdoc page resolves `#section` and `page2.html` against the host app, so following them would load the app.
 * In-page links scroll here instead, web and email links get their own tab, and every other link does nothing.
 * Listens on `window` so the page's own handlers run first and can cancel the click.
 */
const LINK_HANDLER = `<script>(function () {
  function findSection(id) {
    return document.getElementById(id) || document.getElementsByName(id)[0];
  }
  function scrollToSection(id) {
    var section = findSection(id);
    if (!section) {
      try { section = findSection(decodeURIComponent(id)); } catch (error) {}
    }
    if (section) section.scrollIntoView();
    else if (id === '' || id.toLowerCase() === 'top') window.scrollTo(0, 0);
  }
  function onActivate(event) {
    if (event.defaultPrevented || event.button > 1) return;
    var link = event.target.closest && event.target.closest('a[href], area[href]');
    if (!link) return;
    var href = link.getAttribute('href').trim();
    if (/^(https?:|mailto:|\\/\\/)/i.test(href)) {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      return;
    }
    event.preventDefault();
    if (href.charAt(0) === '#') scrollToSection(href.slice(1));
  }
  window.addEventListener('click', onActivate);
  window.addEventListener('auxclick', onActivate);
})();</script>`;

/** Whitespace and comments may precede a doctype without triggering quirks mode. */
const DOCTYPE_PROLOGUE = /^(?:\s|<!--(?:(?!-->)[\s\S])*-->)*<!doctype[^>]*>/i;

/**
 * Adds the link handler to an HTML preview. It goes right after the doctype: any earlier would switch the page to
 * quirks mode, and at the end an unclosed tag or comment in the page could swallow it.
 */
export function withPreviewLinkHandler(html: string): string {
  const prologue = DOCTYPE_PROLOGUE.exec(html)?.[0] ?? '';
  return `${prologue}${LINK_HANDLER}${html.slice(prologue.length)}`;
}
