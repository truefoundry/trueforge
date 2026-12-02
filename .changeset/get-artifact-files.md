---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-sdk": patch
---

Add `GET /api/v1/artifacts/{artifact_id}`, which returns the artifact with its latest `entry_point`, `is_dir`, and `total_bytes`, and `GET /api/v1/artifacts/{artifact_id}/files?path=`, which lists one directory of the latest version with short-lived download URLs (`s3_url`) for files. Artifacts in the artifact list and session artifact list APIs now also include `is_dir` and `total_bytes` (the latest version's total file size in bytes, null before the first version); the update API returns `UpdatedArtifact` without them. Artifacts now store their latest version's files metadata (replacing `latest_entry_point`, backfilled by a migration), and `is_dir` is read from it, defaulting to false. `S3_CONFIG` credentials now also need `s3:GetObject`.
