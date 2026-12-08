import type { MermaidConfig } from 'mermaid';

import { TRUEFORGE_DARK } from '../../theme/presets/index.js';

// Strict mode makes Mermaid sanitize labels and disable click handlers, so model output cannot inject markup.
const SHARED_CONFIG: MermaidConfig = { startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true };

export const MERMAID_LIGHT_CONFIG: MermaidConfig = { ...SHARED_CONFIG, theme: 'default' };

// Entity fill / band / text / border / line — owned by TRUEFORGE_DARK in the theme preset.
const DARK_FILL = TRUEFORGE_DARK.inputBorder;
const DARK_BAND = TRUEFORGE_DARK.secondaryBg;
const DARK_TEXT = TRUEFORGE_DARK.textPrimary;
const DARK_BORDER = TRUEFORGE_DARK.dropdownSelectedItemBg;
const DARK_LINE = TRUEFORGE_DARK.mermaidLine;

/** Mermaid numbers its per-item colours (`pie1`, `git0`, `cScale0`); each one gets the same value so no chart invents a palette. */
function numberedVariables({
  prefix,
  from,
  count,
  value,
}: {
  prefix: string;
  from: number;
  count: number;
  value: string;
}) {
  return Object.fromEntries(Array.from({ length: count }, (_, index) => [`${prefix}${from + index}`, value]));
}

// Most chart types derive their colours from the core keys below; explicit keys remain only where dark mode hardcodes a colour.
export const MERMAID_DARK_CONFIG: MermaidConfig = {
  ...SHARED_CONFIG,
  theme: 'dark',
  themeVariables: {
    darkMode: true,
    background: 'transparent',
    primaryColor: DARK_FILL,
    primaryTextColor: DARK_TEXT,
    primaryBorderColor: DARK_BORDER,
    secondaryColor: DARK_FILL,
    secondaryTextColor: DARK_TEXT,
    secondaryBorderColor: DARK_BORDER,
    tertiaryColor: DARK_FILL,
    tertiaryTextColor: DARK_TEXT,
    tertiaryBorderColor: DARK_BORDER,
    mainBkg: DARK_FILL,
    secondBkg: DARK_FILL,
    nodeBkg: DARK_FILL,
    nodeBorder: DARK_BORDER,
    nodeTextColor: DARK_TEXT,
    clusterBkg: DARK_BAND,
    clusterBorder: DARK_FILL,
    titleColor: DARK_TEXT,
    textColor: DARK_TEXT,
    labelTextColor: DARK_TEXT,
    edgeLabelBackground: DARK_BAND,
    lineColor: DARK_LINE,
    arrowheadColor: DARK_LINE,
    defaultLinkColor: DARK_LINE,
    // Dark mode hardcodes a yellow note and black sequence numbers.
    noteBkgColor: DARK_FILL,
    noteTextColor: DARK_TEXT,
    noteBorderColor: DARK_BORDER,
    sequenceNumberColor: DARK_TEXT,
    // Gantt hardcodes blue active bars, red critical bars and today line, and a blue vertical line.
    sectionBkgColor: DARK_BAND,
    altSectionBkgColor: DARK_BAND,
    sectionBkgColor2: DARK_BAND,
    gridColor: DARK_BORDER,
    taskBkgColor: DARK_FILL,
    taskBorderColor: DARK_BORDER,
    activeTaskBkgColor: DARK_FILL,
    activeTaskBorderColor: DARK_BORDER,
    doneTaskBkgColor: DARK_FILL,
    doneTaskBorderColor: DARK_BORDER,
    critBkgColor: DARK_FILL,
    critBorderColor: DARK_BORDER,
    taskTextColor: DARK_TEXT,
    taskTextLightColor: DARK_TEXT,
    taskTextDarkColor: DARK_TEXT,
    taskTextOutsideColor: DARK_TEXT,
    taskTextClickableColor: DARK_TEXT,
    todayLineColor: TRUEFORGE_DARK.textSecondary,
    vertLineColor: DARK_LINE,
    // State error shapes are hardcoded red in dark mode.
    errorBkgColor: DARK_FILL,
    errorTextColor: DARK_TEXT,
    // Numbered palettes that otherwise rotate hues: pie, gitGraph, timeline, mindmap, and journey.
    ...numberedVariables({ prefix: 'pie', from: 1, count: 12, value: DARK_FILL }),
    pieStrokeColor: DARK_BORDER,
    pieOuterStrokeColor: DARK_BORDER,
    pieTitleTextColor: DARK_TEXT,
    pieSectionTextColor: DARK_TEXT,
    pieLegendTextColor: DARK_TEXT,
    ...numberedVariables({ prefix: 'git', from: 0, count: 8, value: DARK_FILL }),
    ...numberedVariables({ prefix: 'gitInv', from: 0, count: 8, value: DARK_TEXT }),
    ...numberedVariables({ prefix: 'gitBranchLabel', from: 0, count: 8, value: DARK_TEXT }),
    ...numberedVariables({ prefix: 'cScale', from: 0, count: 12, value: DARK_FILL }),
    ...numberedVariables({ prefix: 'cScaleInv', from: 0, count: 12, value: DARK_TEXT }),
    ...numberedVariables({ prefix: 'cScalePeer', from: 0, count: 12, value: DARK_FILL }),
    ...numberedVariables({ prefix: 'cScaleLabel', from: 0, count: 12, value: DARK_TEXT }),
    ...numberedVariables({ prefix: 'fillType', from: 0, count: 8, value: DARK_FILL }),
  },
};

const INLINE_COLOR_REPLACEMENTS: Record<string, string> = { fill: DARK_FILL, stroke: DARK_BORDER, color: DARK_TEXT };

/**
 * When model output paints nodes inline (`classDef`/`style`/`linkStyle`, like an inline `style` beating a class),
 * we rewrite only the colour values to the dark grey in dark mode, keeping the line intact so the diagram still parses.
 */
export function neutralizeInlineColors(code: string): string {
  return code
    .split('\n')
    .map(line => {
      // rgb form of TRUEFORGE_DARK.secondaryBg (#27272A).
      if (/^\s*rect\s+rgba?\s*\(/.test(line)) return line.replace(/rgba?\s*\([^)]*\)/, 'rgb(39, 39, 42)');
      if (!/^\s*(?:classDef|style|linkStyle)\b/.test(line)) return line;
      return line.replace(
        /\b(fill|stroke|color)(\s*:\s*)(?:[^,;\s]*\([^)]*\)|[^,;\s]+)/g,
        (_match, property: string, separator: string) =>
          `${property}${separator}${INLINE_COLOR_REPLACEMENTS[property] ?? DARK_FILL}`,
      );
    })
    .join('\n');
}
