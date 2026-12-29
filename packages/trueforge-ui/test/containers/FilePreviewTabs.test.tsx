// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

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
});
