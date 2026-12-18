import type Database from 'better-sqlite3';

/** Operator-controlled checkpoint; an older backup without this marker cannot start. */
export function verifyRecoveryCheckpoint(input: { database: Database.Database; expected: string }): void {
  if (!/^[0-9a-f]{32}$/.test(input.expected)) {
    throw new Error('Invalid SQLite recovery checkpoint');
  }
  const exists = input.database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'trueforge_recovery_checkpoint'")
    .get();
  if (exists === undefined) {
    throw new Error('SQLite recovery checkpoint missing; possible outdated backup');
  }
  const rows: unknown[] = input.database.prepare('SELECT checkpoint FROM trueforge_recovery_checkpoint').all();
  const row = rows[0];
  if (
    rows.length !== 1 ||
    typeof row !== 'object' ||
    row === null ||
    !('checkpoint' in row) ||
    row.checkpoint !== input.expected
  ) {
    throw new Error('SQLite recovery checkpoint mismatch; possible outdated backup');
  }
}

export function rotateRecoveryCheckpoint(input: { database: Database.Database; checkpoint: string }): void {
  if (!/^[0-9a-f]{32}$/.test(input.checkpoint)) {
    throw new Error('Invalid SQLite recovery checkpoint');
  }
  input.database
    .transaction(() => {
      input.database.exec(
        'CREATE TABLE IF NOT EXISTS trueforge_recovery_checkpoint (checkpoint TEXT NOT NULL PRIMARY KEY)',
      );
      input.database.prepare('DELETE FROM trueforge_recovery_checkpoint').run();
      input.database.prepare('INSERT INTO trueforge_recovery_checkpoint VALUES (?)').run(input.checkpoint);
    })
    .immediate();
}
