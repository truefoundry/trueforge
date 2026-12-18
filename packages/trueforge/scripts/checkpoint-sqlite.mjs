import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { resolve } from 'node:path';
import { verifyDatabaseIdentity } from '../src/db/sqlite/databaseIdentity.ts';
import { rotateRecoveryCheckpoint, verifyRecoveryCheckpoint } from '../src/db/sqlite/recoveryCheckpoint.ts';

const [filename, backupFilename, identity, previous, confirmation] = process.argv.slice(2);
if (
  !filename ||
  !backupFilename ||
  !identity ||
  !previous ||
  confirmation !== '--confirm-offline' ||
  process.argv.length !== 7
) {
  throw new Error(
    'Usage: checkpoint:sqlite <database> <new-backup> <identity> <previous-checkpoint-or-none> --confirm-offline',
  );
}
const path = resolve(filename);
const backup = resolve(backupFilename);
const db = new Database(path, { fileMustExist: true });
try {
  verifyDatabaseIdentity({ database: db, expected: identity });
  if (previous === 'none') {
    if (db.prepare("SELECT name FROM sqlite_master WHERE name = 'trueforge_recovery_checkpoint'").get()) {
      throw new Error('Existing checkpoint requires its current expected value');
    }
  } else {
    verifyRecoveryCheckpoint({ database: db, expected: previous });
  }
  closeSync(openSync(backup, 'wx', 0o600));
  await db.backup(backup);
  const check = new Database(backup, { readonly: true, fileMustExist: true });
  try {
    if (check.pragma('integrity_check', { simple: true }) !== 'ok') {
      throw new Error('Backup integrity check failed');
    }
  } finally {
    check.close();
  }
  const checkpoint = randomBytes(16).toString('hex');
  rotateRecoveryCheckpoint({ database: db, checkpoint });
  console.log(`SQLITE_EXPECTED_RECOVERY_CHECKPOINT=${checkpoint}`);
} finally {
  db.close();
}
