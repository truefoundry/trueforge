import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execPath, platform } from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const win32Shell = platform === 'win32' ? { shell: true } : {};

// Create a temporary directory to test the package exports
const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const tempDir = await mkdtemp(path.join(packageRoot, 'test', '.package-smoke-'));

try {
  // Packed UI still imports @truefoundry/trueforge-sdk at runtime (external).
  // Build SDK dist here so this smoke matches npm consumers (no trueforge-dev).
  execFileSync('pnpm', ['--filter', '@truefoundry/trueforge-sdk', 'build'], {
    cwd: path.resolve(packageRoot, '../..'),
    stdio: 'inherit',
    ...win32Shell,
  });

  // create a tarball of the package
  execFileSync('pnpm', ['pack', '--pack-destination', tempDir], {
    cwd: packageRoot,
    stdio: 'inherit',
    ...win32Shell,
  });

  // confirm that the tarball was created
  const tarballs = (await readdir(tempDir)).filter(file => file.endsWith('.tgz'));
  assert.equal(tarballs.length, 1, 'Expected pnpm pack to create one tarball');
  const [tarballName] = tarballs;
  assert.ok(tarballName);

  // extract the tarball into a temporary directory
  const packageDir = path.join(tempDir, 'node_modules', '@truefoundry', 'trueforge-ui');
  await mkdir(packageDir, { recursive: true });
  execFileSync('tar', ['-xzf', path.join(tempDir, tarballName), '--strip-components=1', '-C', packageDir]);

  // Plugin adapter depends on @truefoundry/trueforge-sdk (workspace:* in monorepo) — expose it to the smoke consumer.
  const sdkSource = path.resolve(packageRoot, '../trueforge-sdk');
  const sdkLink = path.join(tempDir, 'node_modules', '@truefoundry', 'trueforge-sdk');
  await symlink(sdkSource, sdkLink, platform === 'win32' ? 'junction' : undefined);

  // create a package.json for the consumer
  await writeFile(
    path.join(tempDir, 'package.json'),
    `${JSON.stringify({ name: 'trueforge-ui-package-smoke', private: true, type: 'module' }, null, 2)}\n`,
  );

  // create a consumer.mjs file that imports the package and verifies that the package exports are valid
  await writeFile(
    path.join(tempDir, 'consumer.mjs'),
    `import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const sdk = await import('@truefoundry/trueforge-ui');
const assistantUi = await import('@truefoundry/trueforge-ui/assistant-ui');
const trueforgeAdapter = await import('@truefoundry/trueforge-ui/plugins/trueforge-agent-server-adapter');

assert.equal(typeof sdk.TrueForgeUI, 'function');
assert.equal(typeof sdk.createTrueForgeServer, 'function');
assert.equal(typeof sdk.useMCPAuth, 'function');
assert.equal(typeof assistantUi.useAui, 'function');
assert.equal(typeof assistantUi.useAuiState, 'function');
assert.equal(typeof trueforgeAdapter.createTrueForgeAgentUIServer, 'function');

const stylesPath = fileURLToPath(import.meta.resolve('@truefoundry/trueforge-ui/styles.css'));
await access(stylesPath);
const openUiStylesPath = fileURLToPath(import.meta.resolve('@truefoundry/trueforge-ui/openui.css'));
await access(openUiStylesPath);

const { readdir, readFile } = await import('node:fs/promises');
const { dirname, join } = await import('node:path');
const publishedStyles = await readFile(stylesPath, 'utf8');
assert.ok(
  publishedStyles.includes('.aui-openui'),
  'Expected published styles.css to keep OpenUI rules for SSR and static CSS imports',
);
const publishedOpenUiStyles = await readFile(openUiStylesPath, 'utf8');
assert.ok(publishedOpenUiStyles.includes('.aui-openui'), 'Expected openui.css to include OpenUI rules');
const packageDist = dirname(fileURLToPath(import.meta.resolve('@truefoundry/trueforge-ui')));
const jsFiles = (await readdir(packageDist)).filter(name => name.endsWith('.js'));
const embedded = await Promise.all(jsFiles.map(name => readFile(join(packageDist, name), 'utf8')));
const coreStyleChunk = embedded.find(
  source => source.includes('trueforge-ui-styles') && source.includes('--color-indigo-500'),
);
assert.ok(coreStyleChunk, 'Expected bundled JS to embed SDK stylesheet');
assert.ok(
  !coreStyleChunk.includes('.aui-openui'),
  'Expected runtime-embedded core stylesheet to omit OpenUI rules',
);
assert.ok(
  embedded.some(source => source.includes('trueforge-ui-openui-styles') && source.includes('.aui-openui')),
  'Expected lazy OpenUI chunk to embed OpenUI stylesheet',
);
const entryChunk = await readFile(join(packageDist, 'index.js'), 'utf8');
assert.ok(
  !entryChunk.includes('@openuidev/'),
  'Expected package entry not to statically import @openuidev/*',
);
`,
  );

  // execute the consumer.mjs file in the temporary directory
  execFileSync(execPath, ['consumer.mjs'], {
    cwd: tempDir,
    stdio: 'inherit',
  });
} finally {
  // clean up the temporary directory
  await rm(tempDir, { recursive: true, force: true });
}
