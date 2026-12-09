---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-sdk": patch
---

Add `GET /api/v1/artifacts/{artifact_id}`, which returns the artifact, and `GET /api/v1/artifacts/{artifact_id}/files?path=`, which lists one directory of the latest version with `path`, `is_dir`, `s3_url` (short-lived download URL), `size_bytes` and `last_modified` (the last two null for directories). The list, session list, get and update artifact APIs now all return the same `Artifact` with `files_metadata` (`is_dir`, `size_bytes`, `entry_point`) from the latest version; the update API no longer returns `UpdatedArtifact`. Artifacts now store their latest version's files metadata (replacing `latest_entry_point`, backfilled by a migration), and `is_dir` defaults to false when missing. `S3_CONFIG` credentials now also need `s3:GetObject`.
