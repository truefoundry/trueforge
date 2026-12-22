/** Discriminator so other `postMessage` traffic is ignored. */
export const HTML_LINK_BRIDGE_MESSAGE_TYPE = 'trueforge.html-preview.link';

export type HtmlPreviewLinkMessage = {
  type: typeof HTML_LINK_BRIDGE_MESSAGE_TYPE;
  href: string;
};

export type HtmlPreviewHrefDecision =
  { action: 'allow-default' } | { action: 'open'; href: string } | { action: 'block' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function hasUrlScheme(href: string): boolean {
  return /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(href);
}

function parseAbsoluteUrl(href: string): URL | null {
  try {
    return new URL(href);
  } catch {
    return null;
  }
}

/**
 * Classifies an `<a href>` from the HTML preview. Relative paths are blocked so the
 * frame cannot navigate away; in-page `#` links keep the browser default.
 */
export function decideHtmlPreviewHref({
  href,
  parentOrigin,
}: {
  href: string;
  parentOrigin: string;
}): HtmlPreviewHrefDecision {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return { action: 'allow-default' };

  if (trimmed.startsWith('//')) {
    try {
      const parsed = new URL(trimmed, parentOrigin);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return { action: 'open', href: parsed.href };
      }
    } catch {
      return { action: 'block' };
    }
    return { action: 'block' };
  }

  // Paths like `page2.html` have no scheme. Resolving them would either stay in the
  // frame or hit the chat origin, so the click is swallowed instead.
  if (!hasUrlScheme(trimmed)) return { action: 'block' };

  const parsed = parseAbsoluteUrl(trimmed);
  if (parsed == null) return { action: 'block' };
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
    return { action: 'open', href: parsed.href };
  }
  // javascript:, data:, vbscript:, and other schemes stay inside the preview.
  return { action: 'block' };
}

/** Treat iframe `postMessage` payloads as untrusted; only this shape is accepted. */
export function isHtmlPreviewLinkMessage(data: unknown): data is HtmlPreviewLinkMessage {
  if (!isRecord(data)) return false;
  return data.type === HTML_LINK_BRIDGE_MESSAGE_TYPE && typeof data.href === 'string';
}

/**
 * Script injected into the HTML srcdoc. The frame cannot use `allow-popups`, so
 * http(s) and mailto clicks are posted to the parent instead of navigating.
 */
export function buildHtmlLinkBridgeScript({ parentOrigin }: { parentOrigin: string }): string {
  const messageType = JSON.stringify(HTML_LINK_BRIDGE_MESSAGE_TYPE);
  const origin = JSON.stringify(parentOrigin);
  return `(function(){
  var TYPE=${messageType};
  var ORIGIN=${origin};
  function hasScheme(href){
    return /^[a-zA-Z][a-zA-Z\\d+.-]*:/.test(href);
  }
  function decide(href){
    var trimmed=String(href||'').trim();
    if(trimmed===''||trimmed.charAt(0)==='#')return {action:'allow-default'};
    if(trimmed.slice(0,2)==='//'){
      try{
        var protocolRelative=new URL(trimmed,ORIGIN);
        if(protocolRelative.protocol==='http:'||protocolRelative.protocol==='https:'){
          return {action:'open',href:protocolRelative.href};
        }
      }catch(e){}
      return {action:'block'};
    }
    if(!hasScheme(trimmed))return {action:'block'};
    try{
      var parsed=new URL(trimmed);
      if(parsed.protocol==='http:'||parsed.protocol==='https:'||parsed.protocol==='mailto:'){
        return {action:'open',href:parsed.href};
      }
    }catch(e){}
    return {action:'block'};
  }
  function anchorFromEvent(event){
    var node=event.target;
    if(!node||!node.closest)return null;
    return node.closest('a[href]');
  }
  function onActivate(event){
    if(event.type==='auxclick'&&event.button!==1)return;
    if(event.type==='click'&&event.button!==0)return;
    var anchor=anchorFromEvent(event);
    if(!anchor)return;
    var decision=decide(anchor.getAttribute('href'));
    if(decision.action==='allow-default')return;
    // The page already cancelled this click, so the preview must not open a tab.
    if(event.defaultPrevented)return;
    event.preventDefault();
    if(decision.action!=='open')return;
    parent.postMessage({type:TYPE,href:decision.href},ORIGIN);
  }
  // Bubble after the page's own handlers so preventDefault / return false can cancel the open.
  document.addEventListener('click',onActivate,false);
  document.addEventListener('auxclick',onActivate,false);
})();`;
}

/** Appends the link bridge so fragment HTML and full documents both get the click handler. */
export function withHtmlLinkBridge({ html, parentOrigin }: { html: string; parentOrigin: string }): string {
  return `${html}<script>${buildHtmlLinkBridgeScript({ parentOrigin })}</script>`;
}
