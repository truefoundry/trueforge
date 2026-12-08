import { describe, expect, it } from 'vitest';

import { MERMAID_DARK_CONFIG, MERMAID_LIGHT_CONFIG, neutralizeInlineColors } from '@/atoms/lib/mermaidTheme.js';
import { TRUEFORGE_DARK } from '@/theme/presets/index.js';

describe('mermaidTheme', () => {
  it('keeps strict mode on both configs', () => {
    expect(MERMAID_LIGHT_CONFIG).toMatchObject({ theme: 'default', securityLevel: 'strict' });
    expect(MERMAID_DARK_CONFIG).toMatchObject({ theme: 'dark', securityLevel: 'strict' });
  });

  it('uses the trueforge dark preset greys for entities, including Gantt and numbered palettes', () => {
    const variables = MERMAID_DARK_CONFIG.themeVariables ?? {};
    for (const key of [
      'primaryColor',
      'taskBkgColor',
      'activeTaskBkgColor',
      'critBkgColor',
      'pie1',
      'git0',
      'cScale0',
    ]) {
      expect(variables[key], key).toBe(TRUEFORGE_DARK.inputBorder);
    }
    expect(variables.clusterBkg).toBe(TRUEFORGE_DARK.secondaryBg);
    expect(variables.nodeBorder).toBe(TRUEFORGE_DARK.dropdownSelectedItemBg);
    expect(variables.primaryTextColor).toBe(TRUEFORGE_DARK.textPrimary);
    expect(variables.lineColor).toBe(TRUEFORGE_DARK.mermaidLine);
  });

  it('rewrites inline colours to the dark grey without touching the diagram structure', () => {
    const result = neutralizeInlineColors(
      'graph TD\n  A[Start]:::ok\n  classDef ok fill:#90ee90,stroke:#006400,color:#000000\n  linkStyle 0 stroke:#0000ff',
    );
    expect(result).toContain(
      `classDef ok fill:${TRUEFORGE_DARK.inputBorder},stroke:${TRUEFORGE_DARK.dropdownSelectedItemBg},color:${TRUEFORGE_DARK.textPrimary}`,
    );
    expect(result).toContain(`linkStyle 0 stroke:${TRUEFORGE_DARK.dropdownSelectedItemBg}`);
    expect(result).toContain('A[Start]:::ok');
    expect(result).not.toContain('#90ee90');
  });
});
