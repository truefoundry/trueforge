/**
 * Package version and supported Node range for the OpenAPI document and the CLI.
 *
 * Read from `package.json` next to this module's package root — the same
 * `src/` vs `dist/` layout as `config.ts` (`import.meta` → parent).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PACKAGE_JSON_PATH = path.join(PACKAGE_ROOT, 'package.json');
const PACKAGE_JSON: unknown = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8'));

function readPackageVersion(): string {
  if (typeof PACKAGE_JSON !== 'object' || PACKAGE_JSON === null || !('version' in PACKAGE_JSON)) {
    throw new Error(`${PACKAGE_JSON_PATH} is missing a version field`);
  }
  const { version } = PACKAGE_JSON;
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error(`${PACKAGE_JSON_PATH} version must be a non-empty string`);
  }
  return version;
}

function readNodeEngine(): string | undefined {
  if (typeof PACKAGE_JSON !== 'object' || PACKAGE_JSON === null || !('engines' in PACKAGE_JSON)) {
    return undefined;
  }
  const { engines } = PACKAGE_JSON;
  if (typeof engines !== 'object' || engines === null || !('node' in engines)) {
    return undefined;
  }
  return typeof engines.node === 'string' ? engines.node : undefined;
}

export const PACKAGE_VERSION = readPackageVersion();

/** `engines.node` from package.json, e.g. `>=22.14.0`. */
export const NODE_ENGINE = readNodeEngine();

/** Message when `current` is below an `engines.node` range of the form `>=x.y.z`; other ranges are not checked. */
export function unsupportedNodeMessage({
  engine,
  current,
}: {
  engine: string | undefined;
  current: string;
}): string | undefined {
  const minimum = engine === undefined ? null : /^>=\s*(\d+)\.(\d+)\.(\d+)$/.exec(engine.trim());
  if (minimum === null) {
    return undefined;
  }
  const have = current.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const need = Number(minimum[i + 1]);
    const got = have[i] ?? 0;
    if (got !== need) {
      return got > need
        ? undefined
        : `TrueForge v${PACKAGE_VERSION} needs Node ${minimum[0]}, but this is Node ${current}. Upgrade Node and try again.`;
    }
  }
  return undefined;
}

/** Identifies TrueForge and its version on outbound HTTP (model, MCP, ServiceFoundry). */
export const TRUEFORGE_USER_AGENT = `trueforge/${PACKAGE_VERSION}`;
