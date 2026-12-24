import { describe, expect, it } from 'vitest';

import { sandboxedDocument } from '@/filePreview/sandboxedDocument.js';

describe('sandboxedDocument', () => {
  it('puts the html in the body under a policy that blocks network loads', () => {
    const doc = sandboxedDocument('<p>hi</p><img src="https://example.com/x.png">');
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain('img-src data:');
    expect(doc).not.toContain('connect-src');
    expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<p>hi</p>'));
  });
});
