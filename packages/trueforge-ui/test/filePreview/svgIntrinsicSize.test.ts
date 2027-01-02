import { describe, expect, it } from 'vitest';

import { svgIntrinsicSize } from '@/filePreview/svgIntrinsicSize.js';

describe('svgIntrinsicSize', () => {
  it('uses absolute width and height', () => {
    expect(svgIntrinsicSize('<svg width="2400" height="1100px"></svg>')).toEqual({ width: 2400, height: 1100 });
  });

  it('falls back to the viewBox when sizes are relative or missing', () => {
    expect(svgIntrinsicSize('<svg width="100%" viewBox="0 0 1200 600"></svg>')).toEqual({ width: 1200, height: 600 });
  });

  it('derives the missing side from the viewBox aspect ratio', () => {
    expect(svgIntrinsicSize('<svg width="400" viewBox="0 0 200 100"></svg>')).toEqual({ width: 400, height: 200 });
  });

  it('uses a default size when nothing is declared', () => {
    expect(svgIntrinsicSize('<svg></svg>')).toEqual({ width: 800, height: 600 });
    expect(svgIntrinsicSize('not svg')).toEqual({ width: 800, height: 600 });
  });
});
