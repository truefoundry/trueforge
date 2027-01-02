import Database from 'better-sqlite3';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { createSqliteDb } from '../../../src/db/sqlite/client';

let dir: string;
let path: string;
let backup: string;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tf-rehearsal-'));
  path = join(dir, 'original.sqlite');
  backup = join(dir, 'backup.sqlite');
  const db = createSqliteDb(path);
  try {
    await migrateSqliteToLatest(db);
  } finally {
    await db.destroy();
  }
  const raw = new Database(path);
  try {
    raw
      .prepare('INSERT INTO configuration (tenant_id, manifest, updated_at) VALUES (?, jsonb(?), ?)')
      .run('rehearsal', '{}', '2026-01-01T00:00:00Z');
  } finally {
    raw.close();
  }
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function enroll(input: { path: string; backup: string; confirm?: boolean }) {
  return spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      resolve('scripts/enroll-sqlite-identity.mjs'),
      input.path,
      input.backup,
      ...(input.confirm === false ? [] : ['--confirm-offline']),
    ],
    { encoding: 'utf8' },
  );
}
function readData(filename: string) {
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    return {
      rows: db.prepare('SELECT * FROM configuration ORDER BY tenant_id').all(),
      migrations: db.prepare('SELECT * FROM kysely_migration ORDER BY name').all(),
      integrity: db.pragma('integrity_check', { simple: true }),
    };
  } finally {
    db.close();
  }
}

test('real offline command preserves data, supports post-enrollment restore and requires explicit pre-enrollment recovery', async () => {
  const baseline = readData(path);
  const run = enroll({ path, backup });
  expect(run.status).toBe(0);
  const identity = /SQLITE_EXPECTED_DATABASE_ID=([a-f0-9]{32})/.exec(run.stdout)?.[1];
  if (identity === undefined) throw new Error(run.stderr || 'Missing identity');
  expect(readData(backup)).toEqual(baseline);
  expect(readData(path)).toEqual(baseline);
  const db = createSqliteDb(path, identity);
  try {
    await migrateSqliteToLatest(db);
  } finally {
    await db.destroy();
  }
  const postBackup = join(dir, 'post.sqlite');
  const raw = new Database(path);
  try {
    await raw.backup(postBackup);
  } finally {
    raw.close();
  }
  const restored = createSqliteDb(postBackup, identity);
  try {
    await migrateSqliteToLatest(restored);
  } finally {
    await restored.destroy();
  }
  expect(readData(postBackup)).toEqual(baseline);
  const preRestore = join(dir, 'pre-restore.sqlite');
  copyFileSync(backup, preRestore);
  expect(() => createSqliteDb(preRestore, identity)).toThrow('identity missing');
  const recovery = enroll({ path: preRestore, backup: join(dir, 'recovery-backup.sqlite') });
  expect(recovery.status).toBe(0);
  const replacement = /SQLITE_EXPECTED_DATABASE_ID=([a-f0-9]{32})/.exec(recovery.stdout)?.[1];
  if (replacement === undefined) throw new Error('Missing replacement identity');
  expect(replacement).not.toBe(identity);
  expect(() => createSqliteDb(preRestore, identity)).toThrow('identity mismatch');
  const recovered = createSqliteDb(preRestore, replacement);
  try {
    await migrateSqliteToLatest(recovered);
  } finally {
    await recovered.destroy();
  }
  expect(readData(preRestore)).toEqual(baseline);
  expect(enroll({ path, backup: join(dir, 'second.sqlite') }).status).not.toBe(0);
});

test('existing backup and missing confirmation block enrollment without changing original data', () => {
  const baseline = readData(path);
  writeFileSync(backup, 'preserve this backup');
  expect(enroll({ path, backup }).status).not.toBe(0);
  expect(readFileSync(backup, 'utf8')).toBe('preserve this backup');
  expect(enroll({ path, backup: join(dir, 'unused.sqlite'), confirm: false }).status).not.toBe(0);
  expect(existsSync(join(dir, 'unused.sqlite'))).toBe(false);
  expect(readData(path)).toEqual(baseline);
  expect(() => createSqliteDb(path, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toThrow('identity missing');
});

test('checkpoint rotation rejects older same-identity backups before migration', async () => {
  const result = enroll({ path, backup });
  const identity = /SQLITE_EXPECTED_DATABASE_ID=([a-f0-9]{32})/.exec(result.stdout)?.[1];
  if (identity === undefined) throw new Error(result.stderr);
  function checkpoint(previous: string, destination: string) {
    const run = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('scripts/checkpoint-sqlite.mjs'),
        path,
        destination,
        identity ?? '',
        previous,
        '--confirm-offline',
      ],
      { encoding: 'utf8' },
    );
    expect(run.status).toBe(0);
    const value = /SQLITE_EXPECTED_RECOVERY_CHECKPOINT=([a-f0-9]{32})/.exec(run.stdout)?.[1];
    if (value === undefined) throw new Error(run.stderr);
    return value;
  }
  const first = checkpoint('none', join(dir, 'before-first.sqlite'));
  const older = join(dir, 'before-second.sqlite');
  const second = checkpoint(first, older);
  expect(second).not.toBe(first);
  expect(() => createSqliteDb(older, identity, second)).toThrow('checkpoint mismatch');
  expect(() => createSqliteDb(path, identity, first)).toThrow('checkpoint mismatch');
  const current = createSqliteDb(path, identity, second);
  try {
    await migrateSqliteToLatest(current);
  } finally {
    await current.destroy();
  }
});
