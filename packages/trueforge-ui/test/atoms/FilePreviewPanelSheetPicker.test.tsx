// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FilePreviewPanel } from '@/atoms/FilePreviewPanel.js';
import { parseSpreadsheet } from '@/filePreview/parseSpreadsheet.js';

vi.mock('@/filePreview/parseSpreadsheet.js', () => ({ parseSpreadsheet: vi.fn() }));

const TABLE = { rowsTruncated: false, columnsTruncated: false };

function renderWorkbook(onClose: () => void) {
  vi.mocked(parseSpreadsheet).mockResolvedValue([
    { name: 'People', table: { headers: ['name'], rows: [['Ada']], ...TABLE } },
    { name: 'Totals', table: { headers: ['sum'], rows: [['9']], ...TABLE } },
  ]);
  return render(
    <FilePreviewPanel
      name="report.xlsx"
      placement="side"
      view={{ status: 'document', format: 'xlsx', blob: new Blob(['x']) }}
      onClose={onClose}
    />,
  );
}

describe('FilePreviewPanel sheet picker', () => {
  it('closes the open sheet menu on Escape without closing the preview', async () => {
    const onClose = vi.fn();
    renderWorkbook(onClose);

    fireEvent.click(await screen.findByRole('button', { name: /^Sheet/ }));
    const option = screen.getByRole('option', { name: 'People' });
    fireEvent.keyDown(option, { key: 'Escape' });

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes the preview on Escape once the menu is closed', async () => {
    const onClose = vi.fn();
    renderWorkbook(onClose);

    const trigger = await screen.findByRole('button', { name: /^Sheet/ });
    fireEvent.keyDown(trigger, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves Escape to the open menu after focus moved elsewhere in the panel', async () => {
    const onClose = vi.fn();
    renderWorkbook(onClose);

    fireEvent.click(await screen.findByRole('button', { name: /^Sheet/ }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close preview' }), { key: 'Escape' });

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
