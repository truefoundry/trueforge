/**
 * Build-time placeholder. The tsup `embed-css` plugin replaces this module with
 * the contents of `dist/openui.css` so `ensureOpenUiStyles` injects OpenUI CSS
 * only when an OpenUI fence mounts. Source/tests see an empty string until built.
 */
export const EMBEDDED_OPENUI_STYLES = '';
