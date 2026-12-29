/**
 * Root `pnpm version` entry for changesets/action.
 *
 * `changeset version` only patches package.json (+ CHANGELOG). Generation bakes two
 * versions the bump would otherwise leave stale: Fern stamps the SDK version into
 * generated TS/Python, and `info.version` in both openapi.json copies is the
 * `@truefoundry/trueforge` version. So when either package moved, mirror the SDK
 * version into `python/trueforge_sdk/pyproject.toml`, re-run `pnpm sdk:generate`, and
 * stage that output.
 *
 * Versioning is skipped when there is nothing to version, which is what a
 * re-dispatch of an already-versioned release branch looks like.
 */
import { readChangesets } from '@changesets/read';
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPreState } from './prepare-release.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sdkPackageJson = 'packages/trueforge-sdk/package.json';
const serverPackageJson = 'packages/trueforge/package.json';
const pythonPyprojectPath = path.join(rootDir, 'python/trueforge_sdk/pyproject.toml');

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: rootDir,
      stdio: 'inherit',
      env: process.env,
    });
    child.on('error', error => {
      reject(new Error(`Failed to spawn ${command} ${args.join(' ')}`, { cause: error }));
    });
    child.on('close', code => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} ${args.join(' ')} exited with code ${String(code)}`));
    });
  });
}

/** @param {string} relativePath package.json to read, relative to the repo root. */
async function readPackageVersion(relativePath) {
  let raw;
  try {
    raw = await readFile(path.join(rootDir, relativePath), 'utf8');
  } catch (error) {
    throw new Error(`Failed to read ${relativePath}`, { cause: error });
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Failed to parse ${relativePath}`, { cause: error });
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${relativePath} must be a JSON object`);
  }
  if (!('version' in parsed) || typeof parsed.version !== 'string' || parsed.version.length === 0) {
    throw new Error(`${relativePath} is missing a non-empty string version`);
  }
  return parsed.version;
}

/** Lockstep: Poetry version tracks the Changesets-bumped TS SDK version. */
async function setPythonSdkVersion(version) {
  let toml;
  try {
    toml = await readFile(pythonPyprojectPath, 'utf8');
  } catch (error) {
    throw new Error('Failed to read python/trueforge_sdk/pyproject.toml', { cause: error });
  }

  // Match on the field, not on the content changing: a server-only bump reaches here with
  // Python already at `version`, and that is a no-op, not a malformed file.
  const field = /^version\s*=\s*"[^"]+"/m;
  if (!field.test(toml)) {
    throw new Error('python/trueforge_sdk/pyproject.toml is missing version = "…"');
  }
  await writeFile(pythonPyprojectPath, toml.replace(field, `version = "${version}"`), 'utf8');
  console.log(`Python SDK version → ${version}`);
}

function readPoetryVersion(toml) {
  const match = /^version\s*=\s*"([^"]+)"/m.exec(toml);
  if (match === null) {
    throw new Error('python/trueforge_sdk/pyproject.toml is missing version = "…"');
  }
  return match[1];
}

const before = await readPackageVersion(sdkPackageJson);
const serverBefore = await readPackageVersion(serverPackageJson);
let pythonToml;
try {
  pythonToml = await readFile(pythonPyprojectPath, 'utf8');
} catch (error) {
  throw new Error('Failed to read python/trueforge_sdk/pyproject.toml', { cause: error });
}
const pythonBefore = readPoetryVersion(pythonToml);

// `changeset version` exits 1 on an empty release plan, and a release branch
// that has already been versioned has one: its changesets are consumed and its
// pre.json is gone. Mid-exit pre state is not empty - versioning is what drops
// the -rc suffixes - so it still runs.
const [pending, preState] = await Promise.all([readChangesets(rootDir), readPreState(rootDir)]);
if (pending.length === 0 && (preState === null || preState.mode !== 'exit')) {
  console.log('No unreleased changesets; leaving package versions as they are');
} else {
  await run('pnpm', ['changeset', 'version']);
}
const after = await readPackageVersion(sdkPackageJson);
const serverAfter = await readPackageVersion(serverPackageJson);

const sdkMoved = before !== after;
const pythonDiverged = pythonBefore !== after;
const serverMoved = serverBefore !== serverAfter;

if (!sdkMoved && !pythonDiverged && !serverMoved) {
  console.log(`SDK (${after}) and server (${serverAfter}) versions unchanged; skipping sdk:generate`);
} else {
  if (sdkMoved) {
    console.log(`SDK version ${before} → ${after}; regenerating SDK so Fern rebakes version literals`);
  } else if (pythonDiverged) {
    console.log(`Python SDK ${pythonBefore} diverged from TS ${after}; syncing and regenerating`);
  } else {
    console.log(`Server version ${serverBefore} → ${serverAfter}; regenerating so openapi.json info.version matches`);
  }
  await setPythonSdkVersion(after);
  await run('pnpm', ['sdk:generate']);
  await run('git', [
    'add',
    '.github/fern/openapi',
    'docs/openapi.json',
    'packages/trueforge-sdk',
    'python/trueforge_sdk',
    'pnpm-lock.yaml',
  ]);
}
