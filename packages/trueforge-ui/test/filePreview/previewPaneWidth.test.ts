import { describe, expect, it } from 'vitest';

import { clampPreviewWidth, defaultPreviewWidth } from '@/filePreview/previewPaneWidth.js';

describe('clampPreviewWidth', () => {
  it('keeps the pane between a minimum and a chat-safe max', () => {
    expect(clampPreviewWidth({ requested: 100, rowWidth: 1000 })).toBe(18 * 16);
    // closed: 28rem chat → 1000 - 448 = 552
    expect(clampPreviewWidth({ requested: 900, rowWidth: 1000 })).toBe(552);
    expect(clampPreviewWidth({ requested: 420, rowWidth: 1000 })).toBe(420);
  });

  it('reserves chat plus artifacts list when the list is open', () => {
    // 24rem chat + 20rem list → 1000 - 704 = 296
    expect(clampPreviewWidth({ requested: 900, rowWidth: 1000, artifactsListOpen: true })).toBe(296);
  });

  it('defaults to half of the row', () => {
    expect(defaultPreviewWidth(2000)).toBe(1000);
  });
});
