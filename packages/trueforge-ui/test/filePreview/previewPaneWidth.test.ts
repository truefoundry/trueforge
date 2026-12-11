import { describe, expect, it } from 'vitest';

import { clampPreviewWidth, defaultPreviewWidth, sessionArtifactsReservedPx } from '@/filePreview/previewPaneWidth.js';

describe('clampPreviewWidth', () => {
  it('keeps the pane between a minimum and a chat-safe max', () => {
    expect(clampPreviewWidth({ requested: 100, rowWidth: 1000 })).toBe(18 * 16);
    expect(clampPreviewWidth({ requested: 900, rowWidth: 1000 })).toBe(552);
    expect(clampPreviewWidth({ requested: 420, rowWidth: 1000 })).toBe(420);
  });

  it('reserves chat plus list width when the list is present', () => {
    expect(clampPreviewWidth({ requested: 900, rowWidth: 1000, reservedPx: 20 * 16 })).toBe(296);
  });

  it('defaults to half of the row', () => {
    expect(defaultPreviewWidth(2000)).toBe(1000);
  });
});

describe('sessionArtifactsReservedPx', () => {
  it('uses the open end-state width, not a measured mid-transition box', () => {
    const row = document.createElement('div');
    const col = document.createElement('div');
    col.setAttribute('data-slot', 'aui_session-artifacts');
    col.setAttribute('data-state', 'open');
    row.append(col);
    expect(sessionArtifactsReservedPx(row)).toBe(20 * 16);
  });

  it('is zero when closed, missing, or display:none', () => {
    expect(sessionArtifactsReservedPx(null)).toBe(0);

    const row = document.createElement('div');
    const col = document.createElement('div');
    col.setAttribute('data-slot', 'aui_session-artifacts');
    col.setAttribute('data-state', 'closed');
    row.append(col);
    expect(sessionArtifactsReservedPx(row)).toBe(0);

    col.setAttribute('data-state', 'open');
    col.style.display = 'none';
    expect(sessionArtifactsReservedPx(row)).toBe(0);
  });
});
