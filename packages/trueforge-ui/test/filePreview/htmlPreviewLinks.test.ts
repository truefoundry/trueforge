// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { openPreviewLink, withPreviewLinkHandler } from '@/filePreview/htmlPreviewLinks.js';

function parse(html: string): Document {
  return new DOMParser().parseFromString(withPreviewLinkHandler(html), 'text/html');
}

function addLink(href: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.setAttribute('href', href);
  document.body.append(link);
  return link;
}

function click(link: Element): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  link.dispatchEvent(event);
  return event;
}

beforeAll(() => {
  // jsdom does not run scripts from parsed markup, so the handler is evaluated once against this window.
  new Function(parse('').querySelector('script')?.textContent ?? '')();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('withPreviewLinkHandler', () => {
  it('keeps the page in standards mode and survives markup left open at the end', () => {
    const page = parse('<!-- report --><!doctype html><h1>Hi</h1><!-- cut off');

    expect(page.compatMode).toBe('CSS1Compat');
    expect(page.querySelector('h1')?.textContent).toBe('Hi');
    expect(page.querySelector('script')).not.toBeNull();
  });

  it.each(['https://example.com', 'mailto:dev@example.com', 'page2.html'])('sends %s to the app', href => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);

    expect(click(addLink(href)).defaultPrevented).toBe(true);
    expect(post).toHaveBeenCalledWith({ previewLink: href }, window.location.origin);
  });

  it('sends the link even when the page stops the click', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const link = addLink('https://example.com');
    link.addEventListener('click', event => event.stopPropagation());

    click(link);

    expect(post).toHaveBeenCalledOnce();
  });

  it('scrolls to a section instead of sending it', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const section = document.createElement('section');
    section.id = 'costs';
    section.scrollIntoView = vi.fn();
    document.body.append(section);

    expect(click(addLink('#costs')).defaultPrevented).toBe(true);
    expect(section.scrollIntoView).toHaveBeenCalledOnce();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('openPreviewLink', () => {
  function send(previewLink: string, { fromFrame = true } = {}) {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const event = new MessageEvent('message', { data: { previewLink }, source: window });
    openPreviewLink({ event, frame: fromFrame ? window : null });
    return open;
  }

  it.each(['https://example.com/', 'mailto:dev@example.com'])('opens %s in a new tab', href => {
    expect(send(href)).toHaveBeenCalledWith(href, '_blank', 'noopener,noreferrer');
  });

  it.each(['page2.html', '/docs', 'javascript:alert(1)', 'data:text/html,hi'])('ignores %s', href => {
    expect(send(href)).not.toHaveBeenCalled();
  });

  it('ignores messages that are not from the preview frame', () => {
    expect(send('https://example.com/', { fromFrame: false })).not.toHaveBeenCalled();
  });
});
