---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
---

Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources and `READ`/`WRITE` actions, and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Session owners now also get `READ`. Add `GET /api/v1/role-assignments` to list who holds a role on a session or artifact, and `POST /api/v1/role-assignments` to grant and revoke those roles; granting a role to the artifact creator is rejected. Artifact endpoints honour granted `READ` and `WRITE` roles instead of allowing only the creator.
