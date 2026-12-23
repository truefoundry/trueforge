// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { withPreviewLinkHandler } from '@/filePreview/htmlPreviewLinks.js';

function parse(html: string): Document {
  return new DOMParser().parseFromString(withPreviewLinkHandler(html), 'text/html');
}

function handlerSource(html: string): string {
  return parse(html).querySelector('script')?.textContent ?? '';
}

beforeAll(() => {
  // jsdom does not run scripts from parsed markup, so the handler is evaluated once against this window.
  new Function(handlerSource(''))();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function click(link: Element, { type = 'click', button = 0 }: { type?: string; button?: number } = {}): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button });
  link.dispatchEvent(event);
  return event;
}

function addLink(href: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.setAttribute('href', href);
  document.body.append(link);
  return link;
}

describe('withPreviewLinkHandler', () => {
  it.each([
    '<!doctype html><html><body><h1>Hi</h1></body></html>',
    '\n<!-- report --><!-- v2 -->\n<!DOCTYPE html><html><body><h1>Hi</h1></body></html>',
  ])('keeps the page in standards mode: %j', html => {
    const page = parse(html);
    expect(page.compatMode).toBe('CSS1Compat');
    expect(page.querySelector('h1')?.textContent).toBe('Hi');
  });

  it.each(['<p>Hi</p><script>var a = 1;', '<p>Hi</p><!-- cut off', '<p>Hi</p><textarea>', '<p>Hi</p><a href="x'])(
    'survives markup left open at the end: %j',
    html => {
      expect(handlerSource(html)).toBe(handlerSource(''));
    },
  );
});

describe('preview link handler', () => {
  it.each(['https://example.com/docs', 'HTTP://example.com', '//example.com', 'mailto:dev@example.com'])(
    'opens %s in a new tab',
    href => {
      const link = addLink(href);
      // The page chose its own target; the preview still must not be navigated away.
      link.target = '_self';
      let prevented: boolean | undefined;
      const stopNavigation = (event: Event) => {
        prevented = event.defaultPrevented;
        event.preventDefault();
      };
      window.addEventListener('click', stopNavigation, { once: true });
      click(link);
      expect(prevented).toBe(false);
      expect(link.target).toBe('_blank');
      expect(link.rel).toBe('noopener noreferrer');
    },
  );

  it.each(['page2.html', './page2.html', '/docs', '', 'javascript:alert(1)', 'data:text/html,hi'])(
    'does nothing for %j',
    href => {
      const link = addLink(href);
      expect(click(link).defaultPrevented).toBe(true);
      expect(click(link, { type: 'auxclick', button: 1 }).defaultPrevented).toBe(true);
      expect(link.hasAttribute('target')).toBe(false);
    },
  );

  it.each([
    ['#costs', 'costs'],
    ['#total%20cost', 'total cost'],
  ])('scrolls to the section for %s', (href, id) => {
    const section = document.createElement('section');
    section.id = id;
    section.scrollIntoView = vi.fn();
    document.body.append(section);
    expect(click(addLink(href)).defaultPrevented).toBe(true);
    expect(section.scrollIntoView).toHaveBeenCalledOnce();
  });

  it('scrolls to the top for a bare #', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    expect(click(addLink('#')).defaultPrevented).toBe(true);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('leaves right-clicks and clicks the page cancelled alone', () => {
    const link = addLink('https://example.com');
    const cancel = (event: Event) => event.preventDefault();
    document.addEventListener('click', cancel, { once: true });
    click(link);
    expect(link.hasAttribute('target')).toBe(false);
    expect(click(addLink('page2.html'), { type: 'auxclick', button: 2 }).defaultPrevented).toBe(false);
  });
});
