import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { enrollDatabaseIdentity } from '../../../src/db/sqlite/databaseIdentity';

const identity = '0123456789abcdef0123456789abcdef';
let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tf-identity-'));
  path = join(dir, 'db.sqlite');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function migrate() {
  const db = createSqliteDb(path);
  try {
    await migrateSqliteToLatest(db);
  } finally {
    await db.destroy();
  }
}

test('legacy installation remains usable without pinning', async () => {
  await migrate();
  const db = createSqliteDb(path);
  await db.destroy();
});
test('pinned missing path does not create a new database', () => {
  expect(() => createSqliteDb(path, identity)).toThrow();
  expect(existsSync(path)).toBe(false);
});
test('unmarked existing database is rejected without enrollment', async () => {
  await migrate();
  expect(() => createSqliteDb(path, identity)).toThrow('identity missing');
});
test('explicit enrollment preserves existing database and works on reopen', async () => {
  await migrate();
  const raw = new Database(path, { fileMustExist: true });
  try {
    enrollDatabaseIdentity({ database: raw, identity });
    expect(() => enrollDatabaseIdentity({ database: raw, identity })).toThrow();
  } finally {
    raw.close();
  }
  const db = createSqliteDb(path, identity);
  try {
    await migrateSqliteToLatest(db);
  } finally {
    await db.destroy();
  }
  expect(() => createSqliteDb(path, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toThrow('identity mismatch');
});
