// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { convertDocx } from '@/filePreview/convertDocx.js';

describe('convertDocx', () => {
  it('converts paragraphs to html and escapes markup in the text', async () => {
    const html = await convertDocx(new Blob([readFileSync(new URL('../fixtures/sample.docx', import.meta.url))]));
    expect(html).toContain('<strong>Quarterly report</strong>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('rejects a file that is not a document', async () => {
    await expect(convertDocx(new Blob(['not a zip']))).rejects.toThrow();
  });
});
