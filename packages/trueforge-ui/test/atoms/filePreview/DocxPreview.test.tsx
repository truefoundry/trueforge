// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DocxPreview } from '@/atoms/filePreview/DocxPreview.js';
import { convertDocx } from '@/filePreview/convertDocx.js';

vi.mock('@/filePreview/convertDocx.js', () => ({ convertDocx: vi.fn() }));

beforeEach(() => {
  vi.mocked(convertDocx).mockReset();
});

describe('DocxPreview', () => {
  it('renders converted html in a script-free frame and says layout is approximate', async () => {
    vi.mocked(convertDocx).mockResolvedValue('<p>Hello</p><script>alert(1)</script>');
    render(<DocxPreview name="brief.docx" blob={new Blob(['x'])} />);

    const frame = await screen.findByTitle('brief.docx');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame.getAttribute('srcdoc')).toContain('<p>Hello</p>');
    expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'");
    expect(screen.getByText(/Layout is approximate/)).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
  });

  it('shows no preview for a corrupt document', async () => {
    vi.mocked(convertDocx).mockRejectedValue(new Error('not a zip'));
    render(<DocxPreview name="brief.docx" blob={new Blob(['x'])} />);

    expect(await screen.findByText('No preview available')).toBeInTheDocument();
    expect(screen.queryByTitle('brief.docx')).not.toBeInTheDocument();
  });
});
