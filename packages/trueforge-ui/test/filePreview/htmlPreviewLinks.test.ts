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

  it.each(['#costs', '#caf%C3%A9'])('jumps to %s inside the page instead of sending it', href => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const historyLength = window.history.length;

    expect(click(addLink(href)).defaultPrevented).toBe(true);
    expect(window.location.hash).toBe(href);
    expect(window.history.length).toBe(historyLength);
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    [
      'preventDefault',
      (link: HTMLAnchorElement) => {
        link.addEventListener('click', event => event.preventDefault());
      },
    ],
    [
      'returnValue',
      (link: HTMLAnchorElement) => {
        link.addEventListener('click', event => {
          event.returnValue = false;
        });
      },
    ],
    [
      'onclick returning false',
      (link: HTMLAnchorElement) => {
        link.onclick = () => false;
      },
    ],
  ])('leaves a hash placeholder canceled with %s where it is', (_name, cancel) => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const link = addLink('#');
    cancel(link);
    const before = window.location.href;

    click(link);

    expect(window.location.href).toBe(before);
    expect(post).not.toHaveBeenCalled();
  });

  it('still finishes the outer hash click when its handler opens another # link', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const outer = addLink('#outer');
    const inner = addLink('#inner');
    const outerClick = vi.fn(() => {
      inner.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    outer.onclick = outerClick;

    click(outer);

    expect(outer.onclick).toBe(outerClick);
    expect(window.location.hash).toBe('#outer');
    expect(post).not.toHaveBeenCalled();
  });
});

describe('openPreviewLink', () => {
  function send(previewLink: string, { fromFrame = true } = {}) {
    const openWebLink = vi.fn();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const event = new MessageEvent('message', { data: { previewLink }, source: window });
    openPreviewLink({ event, frame: fromFrame ? window : null, openWebLink });
    return { openWebLink, open };
  }

  it('hands web links to the confirming opener', () => {
    const { openWebLink, open } = send('https://example.com/');
    expect(openWebLink).toHaveBeenCalledWith('https://example.com/');
    expect(open).not.toHaveBeenCalled();
  });

  it('opens email links in the mail app without asking', () => {
    const { openWebLink, open } = send('mailto:dev@example.com');
    expect(open).toHaveBeenCalledWith('mailto:dev@example.com', '_blank', 'noopener,noreferrer');
    expect(openWebLink).not.toHaveBeenCalled();
  });

  it.each(['page2.html', '/docs', 'javascript:alert(1)', 'data:text/html,hi'])('ignores %s', href => {
    const { openWebLink, open } = send(href);
    expect(openWebLink).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('ignores messages that are not from the preview frame', () => {
    expect(send('https://example.com/', { fromFrame: false }).openWebLink).not.toHaveBeenCalled();
  });
});
