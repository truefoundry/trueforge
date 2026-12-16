---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Breaking: `POST /api/internal/list-permissions` changed its request and response shapes. Requests now send `resources: [{ resource_type, resource_ids }]` instead of a single top-level `resource_type` and `resource_ids`, and responses return `data` as an array with one `{ type, permissions }` entry per requested type instead of a single object, with per-type actions for sessions and artifacts. Direct callers of the internal SDK `listPermissions` method must update their requests and response handling.
