# Database readiness foundation

Both standalone and hosted startup already await the existing migration runner before constructing stores. `/healthz` is a liveness response, not a continuous database check. SQLite can create a new file at the configured path, so an incorrect path may appear as an empty installation. SQLite migrations manage their own transactions; existing migration history alone does not establish physical schema integrity.

After successful migration to latest, startup now checks actual table and column metadata against the declared operational schema for SQLite or the configured PostgreSQL namespace. Missing structures cause startup to throw rather than create an operational runtime. The check is read-only and does not automatically repair drift. Historical targeted PostgreSQL migrations are intentionally excluded.

The contract must be updated with schema changes. This first check does not verify types, constraints, indexes, row contents, database identity, backups, runtime readiness, or governance-ledger consistency. PostgreSQL requires live integration validation. Do not delete a database or migration history to resolve a mismatch. Back up the correct database using an engine-supported consistent backup procedure and inspect the reported discrepancy first.

The five pillars are capability, alignment, safety, data integrity, and operational resilience. RSI remains inactive until protected governance state and runtime enforcement are independently validated.

## Opt-in SQLite identity pinning

Existing installations remain unpinned by default. No automatic enrollment or data movement occurs. To enroll, stop all TrueForge processes, verify the exact SQLite path from your existing startup logs and verify that it contains your expected data. Run from the repository root (with Node 22 and dependencies installed):

```
pnpm --filter @truefoundry/trueforge enroll:sqlite-identity /absolute/path/db.sqlite /absolute/path/pre-enrollment.sqlite --confirm-offline
```

Use a new backup filename in a protected directory. The command uses SQLite's backup API before adding a single identity table. Save the printed `SQLITE_EXPECTED_DATABASE_ID` in the operator-controlled `packages/trueforge/.env` alongside the existing `SQLITE_PATH`. Restart. Missing, unmarked or mismatched files are rejected before migrations and pinned missing paths are not created. Never share the database or backup: it can contain credentials and conversations.

A backup taken after enrollment preserves the identity; a pre-enrollment backup does not. Restore only while stopped, preserve the current database and its SQLite sidecar files, and verify the restored data and migration compatibility. A pre-enrollment restore requires explicit offline enrollment and an intentional configuration update; do not simply disable pinning to bypass a mismatch. Identity is not a freshness check: copies and older backups with the same ID can pass, so governance reconciliation and backup age checks remain necessary. PostgreSQL identity pinning is not yet implemented.

### Rehearsal and stoppage handling

The offline command exclusively creates the backup destination (0600 on POSIX) and runs SQLite `integrity_check` on the backup before enrollment. A failed backup may leave a partial file; preserve it for diagnosis and use a new destination for a retry. The command requires offline confirmation but cannot prove every process has stopped. Keep the database and backup directories operator-controlled.

The disposable integration rehearsal invokes the real enrollment script, compares seeded configuration records and migration history before and after enrollment, checks both pre- and post-enrollment recovery, and verifies refusal to overwrite backups or enroll without confirmation. It does not test your actual installation or demonstrate protection against stale backups with the same identity. If startup stops, record the error and configured path, keep all original files, and investigate using a copy before attempting repair. No automatic rollback of governance authority is allowed.

## Application migration compatibility and explicit recovery checkpoints

SQLite startup now checks that recorded applied migration names form a prefix of the migration names shipped by the running application. A newer or divergent history is rejected before migration execution; pending recognized migrations continue through the existing migration runner. This is schema compatibility, not application semantic-version enforcement or migration content checksums.

For an enrolled installation, an optional operator-pinned recovery checkpoint detects backups made before the most recent explicit checkpoint rotation. Stop all processes and use a new protected backup path:

```
pnpm --filter @truefoundry/trueforge checkpoint:sqlite /absolute/path/db.sqlite /absolute/path/new-backup.sqlite <database-id> none --confirm-offline
```

On later rotations replace `none` with the current configured checkpoint. Save the printed `SQLITE_EXPECTED_RECOVERY_CHECKPOINT` in operator configuration outside the database backup. The command creates and verifies a pre-rotation backup, then rotates the marker. Make a separate consistent post-rotation backup for routine recovery. If interrupted between rotation and configuration update, do not disable checks: inspect the database and backup offline and reconcile the expected marker explicitly. The pre-rotation backup will intentionally be rejected by the newer pin.

This is an opt-in checkpoint boundary, not continuous freshness monitoring. A backup made after the latest rotation can still be stale; restoring the operator configuration together with the database can also defeat the check. No automatic governance restoration, spending reset or RSI activation is authorized. PostgreSQL checkpoint and compatibility enhancements remain outstanding.
