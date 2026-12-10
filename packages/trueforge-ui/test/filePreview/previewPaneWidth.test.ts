import { describe, expect, it } from 'vitest';

import { clampPreviewWidth, defaultPreviewWidth } from '@/filePreview/previewPaneWidth.js';

describe('clampPreviewWidth', () => {
  it('keeps the pane between a minimum and a chat-safe max', () => {
    expect(clampPreviewWidth({ requested: 100, rowWidth: 1000 })).toBe(18 * 16);
    expect(clampPreviewWidth({ requested: 900, rowWidth: 1000 })).toBe(552);
    expect(clampPreviewWidth({ requested: 420, rowWidth: 1000 })).toBe(420);
  });

  it('reserves chat plus measured sibling width when the list is present', () => {
    expect(clampPreviewWidth({ requested: 900, rowWidth: 1000, reservedPx: 20 * 16 })).toBe(296);
  });

  it('defaults to half of the row', () => {
    expect(defaultPreviewWidth(2000)).toBe(1000);
  });
});
