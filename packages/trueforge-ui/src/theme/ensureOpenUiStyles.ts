import { EMBEDDED_OPENUI_STYLES } from './embeddedOpenUiStyles.js';

export const TRUEFORGE_UI_OPENUI_STYLE_ID = 'trueforge-ui-openui-styles';

/**
 * Injects the OpenUI stylesheet once into `document.head` when an OpenUI fence mounts.
 * No-ops during SSR, when already injected, or when CSS was not embedded.
 */
export function ensureOpenUiStyles(css: string = EMBEDDED_OPENUI_STYLES): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(TRUEFORGE_UI_OPENUI_STYLE_ID) != null) return;
  if (css.length === 0) return;

  const el = document.createElement('style');
  el.id = TRUEFORGE_UI_OPENUI_STYLE_ID;
  el.setAttribute('data-trueforge-ui', '');
  el.textContent = css;
  document.head.appendChild(el);
}
