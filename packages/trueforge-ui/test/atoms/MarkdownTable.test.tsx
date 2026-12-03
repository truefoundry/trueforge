// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Markdown } from '@/atoms/Markdown.js';
import type { MarkdownTableProps } from '@/atoms/MarkdownTable.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { triggerBrowserDownload } from '@/utils/triggerBrowserDownload.js';

vi.mock('@/utils/triggerBrowserDownload.js', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/triggerBrowserDownload.js')>()),
  triggerBrowserDownload: vi.fn(),
}));

const TABLE = '| Name | Docs |\n| --- | --- |\n| aviso | [site](https://example.com) |\n| a,b | 4 |';
const CONTENT = `intro\n\n${TABLE}\n\noutro`;

let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

beforeEach(() => {
  writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});

afterEach(() => {
  vi.clearAllMocks();
});

async function copyAs(label: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Copy table' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: label }));
  await waitFor(() => {
    expect(writeText).toHaveBeenCalledTimes(1);
  });
  return writeText.mock.calls[0]?.[0];
}

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error('unexpected FileReader result'));
    };
    reader.onerror = () => {
      reject(new Error('FileReader failed'));
    };
    reader.readAsArrayBuffer(blob);
  });
}

describe('MarkdownTable', () => {
  it('renders the copy and download controls for a GFM table', () => {
    render(<Markdown content={CONTENT} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy table' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download table as CSV' })).toBeInTheDocument();
  });

  it('hides the controls while the message is streaming', () => {
    render(<Markdown content={CONTENT} isStreaming />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy table' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download table as CSV' })).not.toBeInTheDocument();
  });

  it('copies the original markdown source, keeping inline formatting', async () => {
    render(<Markdown content={CONTENT} />);
    expect(await copyAs('Copy as Markdown')).toBe(TABLE);
  });

  it('copies CSV with quoting', async () => {
    render(<Markdown content={CONTENT} />);
    expect(await copyAs('Copy as CSV')).toBe('Name,Docs\r\naviso,site\r\n"a,b",4');
  });

  it('copies TSV', async () => {
    render(<Markdown content={CONTENT} />);
    expect(await copyAs('Copy as TSV')).toBe('Name\tDocs\naviso\tsite\na,b\t4');
  });

  it('downloads the table as a UTF-8 CSV file with a BOM', async () => {
    render(<Markdown content={CONTENT} />);
    fireEvent.click(screen.getByRole('button', { name: 'Download table as CSV' }));

    expect(triggerBrowserDownload).toHaveBeenCalledTimes(1);
    const [blob, filename] = vi.mocked(triggerBrowserDownload).mock.calls[0] ?? [];
    expect(filename).toBe('table.csv');
    expect(blob?.type).toBe('text/csv;charset=utf-8');
    const bytes = new Uint8Array(await readBlob(blob ?? new Blob()));
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3))).toBe('Name,Docs\r\naviso,site\r\n"a,b",4');
  });

  it('lets a host replace the table chrome through the MarkdownTable slot', () => {
    function CustomTable({ children }: MarkdownTableProps) {
      return <section data-testid="custom-table">{children}</section>;
    }

    render(
      <SlotsProvider overrides={{ MarkdownTable: CustomTable }}>
        <Markdown content={CONTENT} />
      </SlotsProvider>,
    );

    expect(screen.getByTestId('custom-table')).toContainElement(screen.getByRole('table'));
    expect(screen.queryByRole('button', { name: 'Copy table' })).not.toBeInTheDocument();
  });
});
