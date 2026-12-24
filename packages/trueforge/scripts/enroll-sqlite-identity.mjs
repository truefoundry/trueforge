import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { resolve } from 'node:path';
import { enrollDatabaseIdentity } from '../src/db/sqlite/databaseIdentity.ts';

const [filename, backupFilename, confirmation] = process.argv.slice(2);
if (!filename || !backupFilename || confirmation !== '--confirm-offline' || process.argv.length !== 5) {
  throw new Error('Usage: pnpm enroll:sqlite-identity <database> <new-backup-file> --confirm-offline');
}
const path = resolve(filename);
const backup = resolve(backupFilename);
if (path === backup) {
  throw new Error('Backup must be a new, separate file');
}
const db = new Database(path, { fileMustExist: true });
try {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session', 'configuration', 'kysely_migration')",
    )
    .all();
  if (tables.length !== 3) {
    throw new Error('Unrecognized TrueForge database');
  }
  if (db.prepare("SELECT name FROM sqlite_master WHERE name = 'trueforge_database_identity'").get()) {
    throw new Error('Database already enrolled; identity unchanged');
  }
  // Reserve a private destination exclusively; never overwrite an existing backup.
  closeSync(openSync(backup, 'wx', 0o600));
  await db.backup(backup);
  const verification = new Database(backup, { readonly: true, fileMustExist: true });
  try {
    const result = verification.pragma('integrity_check', { simple: true });
    if (result !== 'ok') {
      throw new Error('Backup integrity check failed; original database was not enrolled');
    }
  } finally {
    verification.close();
  }
  const identity = randomBytes(16).toString('hex');
  enrollDatabaseIdentity({ database: db, identity });
  console.log(`Backup: ${backup}\nSQLITE_EXPECTED_DATABASE_ID=${identity}`);
} finally {
  db.close();
}
