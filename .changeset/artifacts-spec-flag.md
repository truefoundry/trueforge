---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Add `config.artifacts.enabled` to the agent spec. When on, the agent gets `push_artifact` and `list_artifacts`; `pull_artifact` stays available whenever the agent has a sandbox. It defaults to `false` and requires `config.sandbox.enabled`.
