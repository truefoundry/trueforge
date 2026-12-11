---
'@truefoundry/trueforge': patch
---

Store session shares as resource role grants (`resource_type`, `resource_id`, `role`) in `access_control`; tenant-wide shares are stored as a `user` grant on `*`.
