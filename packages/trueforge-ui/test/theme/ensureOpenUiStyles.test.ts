// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { ensureOpenUiStyles, TRUEFORGE_UI_OPENUI_STYLE_ID } from '@/theme/ensureOpenUiStyles.js';

describe('ensureOpenUiStyles', () => {
  afterEach(() => {
    document.getElementById(TRUEFORGE_UI_OPENUI_STYLE_ID)?.remove();
  });

  it('injects the OpenUI style tag once', () => {
    ensureOpenUiStyles('.aui-openui{width:100%}');
    ensureOpenUiStyles('.aui-openui{width:50%}');

    const nodes = document.querySelectorAll(`#${TRUEFORGE_UI_OPENUI_STYLE_ID}`);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.textContent).toBe('.aui-openui{width:100%}');
  });

  it('does not inject a tag when css is empty', () => {
    ensureOpenUiStyles('');
    expect(document.getElementById(TRUEFORGE_UI_OPENUI_STYLE_ID)).toBeNull();
  });
});
