---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-sdk': patch
---

Agent roles can be granted, listed and revoked through the role assignments API, and a subject can hold several roles on one resource. With `AGENT_RBAC_ENABLED`, agent and session access check the agent role grants stored in TrueForge instead of the original authorizer route.
