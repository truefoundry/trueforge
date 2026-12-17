---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Add `DELETE /api/v1/artifacts/{artifact_id}` to delete an artifact with its versions and access grants. Only the artifact's creator or a manager may delete it.
