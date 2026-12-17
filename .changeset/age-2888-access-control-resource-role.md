---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Store session shares as resource role grants (`resource_type`, `resource_id`, `role`) in `access_control`; tenant-wide shares are stored as a `user` grant on `*`. Session grants no longer include `granted_by_subject`.
