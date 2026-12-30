import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.dirname(fileURLToPath(import.meta.url));
const coreStylesPath = path.join(packageRoot, 'dist', 'core-styles.css');
const embeddedStylesFile = path.join(packageRoot, 'src', 'theme', 'embeddedStyles.ts');
const openUiStylesPath = path.join(packageRoot, 'dist', 'openui.css');
const embeddedOpenUiStylesFile = path.join(packageRoot, 'src', 'theme', 'embeddedOpenUiStyles.ts');

/** esbuild/tsup plugin: replace embedded-style placeholders with minified CSS outputs. */
export function embedCssPlugin() {
  return {
    name: 'trueforge-ui-embed-css',
    setup(build) {
      build.onLoad({ filter: /[/\\]embedded(?:OpenUi)?Styles\.ts$/ }, args => {
        const resolved = path.resolve(args.path);
        if (resolved === embeddedStylesFile) {
          const css = existsSync(coreStylesPath) ? readFileSync(coreStylesPath, 'utf8') : '';
          return {
            contents: `export const EMBEDDED_STYLES = ${JSON.stringify(css)};\n`,
            loader: 'ts',
          };
        }
        if (resolved === embeddedOpenUiStylesFile) {
          const css = existsSync(openUiStylesPath) ? readFileSync(openUiStylesPath, 'utf8') : '';
          return {
            contents: `export const EMBEDDED_OPENUI_STYLES = ${JSON.stringify(css)};\n`,
            loader: 'ts',
          };
        }
        return null;
      });
    },
  };
}
