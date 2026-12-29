---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge-assistant-ui-runtime": patch
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-sdk": patch
---

Save files attached to a turn once and refer to them by id. Turns now return new files as `file_ref` content parts (`id`, `name`, `mime_type`, `size_bytes`), and an edit or rerun sends the id back instead of the content. File content is kept in the database, or in the object store when one is configured and the turn's new files total more than 100 KB. `GET /api/v1/files?session_id=&ids=` returns the content inline or as a download URL, and custom UI servers can implement `listFiles` for previews. Turns saved earlier with inline `file` parts keep working.
