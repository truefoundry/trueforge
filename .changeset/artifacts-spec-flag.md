---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
---

Add `config.artifacts.enabled` to the agent spec (default `false`, requires the sandbox); when on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`. Capabilities report artifacts as `disabled` when the feature flag is on but no sandbox is available.
