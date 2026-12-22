// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  HTML_LINK_BRIDGE_MESSAGE_TYPE,
  buildHtmlLinkBridgeScript,
  decideHtmlPreviewHref,
  isHtmlPreviewLinkMessage,
  withHtmlLinkBridge,
} from '@/filePreview/htmlLinkBridge.js';

const PARENT_ORIGIN = 'https://app.example';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('isHtmlPreviewLinkMessage', () => {
  it('accepts the bridge shape and rejects other payloads', () => {
    expect(isHtmlPreviewLinkMessage({ type: HTML_LINK_BRIDGE_MESSAGE_TYPE, href: 'https://example.com' })).toBe(true);
    expect(isHtmlPreviewLinkMessage({ type: HTML_LINK_BRIDGE_MESSAGE_TYPE })).toBe(false);
    expect(isHtmlPreviewLinkMessage({ type: 'other', href: 'https://example.com' })).toBe(false);
    expect(isHtmlPreviewLinkMessage('https://example.com')).toBe(false);
    expect(isHtmlPreviewLinkMessage(null)).toBe(false);
  });
});

describe('decideHtmlPreviewHref', () => {
  it('opens absolute http(s) and mailto hrefs', () => {
    expect(decideHtmlPreviewHref({ href: 'https://example.com/docs', parentOrigin: PARENT_ORIGIN })).toEqual({
      action: 'open',
      href: 'https://example.com/docs',
    });
    expect(decideHtmlPreviewHref({ href: 'http://example.com', parentOrigin: PARENT_ORIGIN })).toEqual({
      action: 'open',
      href: 'http://example.com/',
    });
    expect(decideHtmlPreviewHref({ href: 'mailto:dev@example.com', parentOrigin: PARENT_ORIGIN })).toEqual({
      action: 'open',
      href: 'mailto:dev@example.com',
    });
  });

  it('resolves protocol-relative hrefs against the parent origin', () => {
    expect(decideHtmlPreviewHref({ href: '//cdn.example.com/app.js', parentOrigin: PARENT_ORIGIN })).toEqual({
      action: 'open',
      href: 'https://cdn.example.com/app.js',
    });
  });

  it('leaves in-page anchors to the browser', () => {
    expect(decideHtmlPreviewHref({ href: '#section', parentOrigin: PARENT_ORIGIN })).toEqual({
      action: 'allow-default',
    });
    expect(decideHtmlPreviewHref({ href: '  #top  ', parentOrigin: PARENT_ORIGIN })).toEqual({
      action: 'allow-default',
    });
  });

  it('blocks relative paths and dangerous schemes', () => {
    expect(decideHtmlPreviewHref({ href: 'page2.html', parentOrigin: PARENT_ORIGIN })).toEqual({ action: 'block' });
    expect(decideHtmlPreviewHref({ href: './page2.html', parentOrigin: PARENT_ORIGIN })).toEqual({ action: 'block' });
    expect(decideHtmlPreviewHref({ href: '/docs', parentOrigin: PARENT_ORIGIN })).toEqual({ action: 'block' });
    expect(decideHtmlPreviewHref({ href: 'javascript:alert(1)', parentOrigin: PARENT_ORIGIN })).toEqual({
      action: 'block',
    });
    expect(decideHtmlPreviewHref({ href: 'data:text/html,hi', parentOrigin: PARENT_ORIGIN })).toEqual({
      action: 'block',
    });
    expect(decideHtmlPreviewHref({ href: 'vbscript:msgbox(1)', parentOrigin: PARENT_ORIGIN })).toEqual({
      action: 'block',
    });
  });
});

describe('withHtmlLinkBridge', () => {
  it('appends the bridge and targets the parent origin', () => {
    const srcDoc = withHtmlLinkBridge({ html: '<h1>Dashboard</h1>', parentOrigin: PARENT_ORIGIN });
    expect(srcDoc.startsWith('<h1>Dashboard</h1>')).toBe(true);
    expect(srcDoc).toContain(JSON.stringify(PARENT_ORIGIN));
    expect(srcDoc).not.toContain('postMessage({type:TYPE,href:decision.href},"*"');
    expect(srcDoc).not.toContain("postMessage({type:TYPE,href:decision.href},'*'");
  });
});

function installBridge() {
  const posted: Array<{ data: unknown; origin: string }> = [];
  vi.spyOn(window, 'postMessage').mockImplementation(
    (data: unknown, targetOrigin?: string | WindowPostMessageOptions) => {
      const origin = typeof targetOrigin === 'string' ? targetOrigin : (targetOrigin?.targetOrigin ?? '');
      posted.push({ data, origin });
    },
  );
  return posted;
}

beforeAll(() => {
  // jsdom does not execute inserted <script> tags, so the bridge is evaluated once for this file.
  new Function(buildHtmlLinkBridgeScript({ parentOrigin: PARENT_ORIGIN }))();
});

function addLink(href: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.setAttribute('href', href);
  anchor.textContent = href;
  document.body.appendChild(anchor);
  return anchor;
}

describe('html link bridge script', () => {
  it('posts http(s) clicks to the parent origin and prevents frame navigation', () => {
    const posted = installBridge();
    const anchor = addLink('https://example.com/docs');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    anchor.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(posted).toEqual([
      { data: { type: HTML_LINK_BRIDGE_MESSAGE_TYPE, href: 'https://example.com/docs' }, origin: PARENT_ORIGIN },
    ]);
  });

  it('treats middle-click like a normal click', () => {
    const posted = installBridge();
    const anchor = addLink('https://example.com/docs');
    const aux = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 });
    anchor.dispatchEvent(aux);
    expect(aux.defaultPrevented).toBe(true);
    expect(posted).toHaveLength(1);
  });

  it('does not post in-page anchors', () => {
    const posted = installBridge();
    const anchor = addLink('#section');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    anchor.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(posted).toEqual([]);
  });

  it('swallows relative and dangerous hrefs without posting', () => {
    const posted = installBridge();
    for (const href of ['page2.html', 'javascript:alert(1)', 'data:text/html,hi', 'vbscript:msgbox(1)']) {
      const anchor = addLink(href);
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
      anchor.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
    }
    expect(posted).toEqual([]);
  });

  it('does not open a link the preview page already cancelled', () => {
    const posted = installBridge();
    const anchor = addLink('https://example.com/docs');
    const cancelClick = (event: Event) => {
      event.preventDefault();
    };
    anchor.addEventListener('click', cancelClick);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    anchor.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(posted).toEqual([]);
  });
});
