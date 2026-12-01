---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-sdk": patch
---

Add `GET /api/v1/artifacts/{artifact_id}`, which returns the artifact with its latest `entry_point` and `is_dir` (true when the latest version has more than one file or nested directories), and `GET /api/v1/artifacts/{artifact_id}/files?path=`, which lists one directory of the latest version with short-lived download URLs (`s3_url`) for files. `S3_CONFIG` credentials now also need `s3:GetObject`.
