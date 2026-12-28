import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { PreviewHeaderControls, PreviewHeaderControlsTarget } from '@/filePreview/PreviewHeaderControls.js';

describe('PreviewHeaderControls', () => {
  it('renders an inline bar when there is no panel', () => {
    const html = renderToString(<PreviewHeaderControls>switch</PreviewHeaderControls>);
    expect(html).toContain('switch');
  });

  it('renders nothing while the panel header has not mounted, so controls never paint in the content', () => {
    const html = renderToString(
      <PreviewHeaderControlsTarget.Provider value={null}>
        <PreviewHeaderControls>switch</PreviewHeaderControls>
      </PreviewHeaderControlsTarget.Provider>,
    );
    expect(html).toBe('');
  });
});
