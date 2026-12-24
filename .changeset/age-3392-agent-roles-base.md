---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
---

Adds the `agent-access`, `agent-session-viewer`, `agent-session-editor` and `agent-manager` roles, an `agent.roles_migrated_at` column, and the `AGENT_RBAC_ENABLED` flag, which `GET /capabilities` reports as `agent_rbac_enabled`.
