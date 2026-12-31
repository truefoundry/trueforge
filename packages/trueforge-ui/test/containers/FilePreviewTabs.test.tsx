// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FilePreviewTabs } from '@/atoms/FilePreviewTabs.js';
import { FilePreviewHost } from '@/containers/FilePreviewHost.js';
import {
  StandaloneFilePreviewProvider,
  useFilePreview,
  type SandboxFilePreviewTarget,
} from '@/filePreview/FilePreviewContext.js';

function file(name: string): SandboxFilePreviewTarget {
  return { name, path: `/tmp/${name}`, turnId: 'turn-1', load: vi.fn(async () => new Blob([`body of ${name}`])) };
}

const files = [file('one.txt'), file('two.txt'), file('three.txt')];

function Openers() {
  const preview = useFilePreview();
  return (
    <>
      {files.map(target => (
        <button key={target.name} type="button" onClick={() => preview.open(target)}>
          open {target.name}
        </button>
      ))}
    </>
  );
}

function App({ sessionId = 'session-1' }: { sessionId?: string }) {
  return (
    <StandaloneFilePreviewProvider scopeKey={sessionId}>
      <Openers />
      <FilePreviewHost />
    </StandaloneFilePreviewProvider>
  );
}

function open(name: string) {
  fireEvent.click(screen.getByRole('button', { name: `open ${name}` }));
}

function tabNames() {
  return screen.queryAllByRole('tab').map(tab => tab.textContent);
}

async function expectPreview(name: string) {
  const panel = screen.getByRole('complementary', { name: `Preview of ${name}` });
  await waitFor(() => expect(panel).toHaveTextContent(`body of ${name}`));
}

describe('file preview tabs', () => {
  it('shows tabs from the second file and does not duplicate a reopened one', async () => {
    render(<App />);

    open('one.txt');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();

    open('two.txt');
    open('one.txt');
    expect(tabNames()).toEqual(['one.txt', 'two.txt']);
    expect(screen.getByRole('tab', { name: 'one.txt' })).toHaveAttribute('aria-selected', 'true');
    await expectPreview('one.txt');

    fireEvent.click(screen.getByRole('tab', { name: 'two.txt' }));
    await expectPreview('two.txt');
  });

  it('closes single tabs, moving to the neighbor of the active one', async () => {
    render(<App />);
    open('one.txt');
    open('two.txt');
    open('three.txt');
    fireEvent.click(screen.getByRole('tab', { name: 'two.txt' }));

    fireEvent.click(screen.getByRole('button', { name: 'Close tab two.txt' }));
    expect(tabNames()).toEqual(['one.txt', 'three.txt']);
    await expectPreview('three.txt');

    fireEvent.click(screen.getByRole('button', { name: 'Close tab one.txt' }));
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    await expectPreview('three.txt');
  });

  it('keeps focus in the preview after closing a tab, so Escape still closes it', () => {
    render(<App />);
    open('one.txt');
    open('two.txt');

    const close = screen.getByRole('button', { name: 'Close tab one.txt' });
    close.focus();
    fireEvent.click(close);

    const panel = screen.getByRole('complementary', { name: 'Preview of two.txt' });
    expect(panel).toHaveFocus();
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('forgets all tabs when the preview is closed or the session changes', () => {
    const { rerender } = render(<App />);
    open('one.txt');
    open('two.txt');
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();

    open('three.txt');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();

    open('one.txt');
    rerender(<App sessionId="session-2" />);
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('offers scroll arrows and turns the mouse wheel sideways when the tabs do not fit', () => {
    // jsdom has no layout, so give the strip more content than room.
    const scrollWidth = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(500);
    const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
    const scrollBy = vi.fn();
    HTMLElement.prototype.scrollBy = scrollBy;

    render(
      <FilePreviewTabs
        items={files.map(({ name, path }) => ({ key: path, name, path }))}
        activeKey="/tmp/one.txt"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const left = screen.getByRole('button', { name: 'Scroll tabs left' });
    expect(left).toHaveAttribute('aria-disabled', 'true');
    expect(left).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Scroll tabs right' }));
    expect(scrollBy).toHaveBeenCalledWith({ left: 100, behavior: 'smooth' });

    const strip = screen.getByRole('tablist');
    // `false` means the default page scroll was cancelled.
    expect(fireEvent.wheel(strip, { deltaY: 80 })).toBe(false);
    expect(strip.scrollLeft).toBe(80);
    fireEvent.scroll(strip);
    expect(left).toHaveAttribute('aria-disabled', 'false');

    scrollWidth.mockRestore();
    clientWidth.mockRestore();
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollBy');
  });

  it('keeps focus on the tab picked inside the panel', async () => {
    render(<App />);
    open('one.txt');
    open('two.txt');

    const tab = screen.getByRole('tab', { name: 'one.txt' });
    tab.focus();
    fireEvent.click(tab);

    await expectPreview('one.txt');
    expect(tab).toHaveFocus();
  });

  it('shows the picked file in the tree when a folder tab is reopened', async () => {
    const entry = (path: string, isDir = false) => ({ path, isDir, size: null, lastModified: null });
    const folderTarget: SandboxFilePreviewTarget = {
      ...file('site'),
      folder: {
        cacheKey: 'site@1',
        entryPoint: 'index.txt',
        list: async path => (path === '' ? [entry('docs/', true), entry('index.txt')] : [entry('docs/guide.txt')]),
        loadFile: async path => new Blob([`body of ${path}`]),
      },
    };
    function OpenFolder() {
      const preview = useFilePreview();
      return (
        <button type="button" onClick={() => preview.open(folderTarget)}>
          open site
        </button>
      );
    }
    render(
      <StandaloneFilePreviewProvider scopeKey="session-1">
        <OpenFolder />
        <Openers />
        <FilePreviewHost />
      </StandaloneFilePreviewProvider>,
    );

    open('site');
    fireEvent.click(await screen.findByRole('button', { name: 'docs' }));
    fireEvent.click(await screen.findByRole('button', { name: 'guide.txt' }));
    open('one.txt');
    fireEvent.click(screen.getByRole('tab', { name: 'guide.txt' }));

    expect(await screen.findByRole('button', { name: 'guide.txt' })).toBeVisible();
  });
});
