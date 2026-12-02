---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
---

Add the `pull_artifact` tool: downloads the latest version of an artifact into the sandbox from S3 with presigned URLs passed only through the exec env, by default into a fresh `artifacts/downloads/{artifact_id}/{pull_id}` directory.
