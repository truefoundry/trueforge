---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-sdk": patch
"@truefoundry/trueforge-assistant-ui-runtime": patch
"@truefoundry/trueforge-ui": patch
---

Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
