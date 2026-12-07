---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Add `config.artifacts.enabled` to the agent spec. When on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`; when off, none. It defaults to `false` and requires the sandbox.
